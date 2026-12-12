/** Current tool admission and reversible Team policy lifetimes on real services. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Tools from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import PtcRuntime from '@deepseek-ai/dsh-ptc-runtime'
import { prepareNativePresentation, readWire } from '../src/presentation.ts'
import { guardPolicy, inheritedFilter, type StrictToolPolicy } from '../src/tool-policy.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose() })
const custom: StrictToolPolicy = { teamId: 'strict', mode: 'custom', allow: ['read'] }

async function setup(program = false) {
  const ctx = new Context()
  contexts.push(ctx)
  // 0.3 chains the registries: SystemPrompt injects `sessionProjections`, which
  // injects `sessionData`, and Tools injects `systemPrompt`. Mount them in order
  // or the whole chain stays pending and `ctx.tools` never appears.
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools)
  const key = {}
  let parent!: Scope
  await ctx.plugin(Object.assign((owner: Context) => { parent = createScope(owner, key) }, { inject: ['tools', 'systemPrompt'] }))
  // DSH 0.3 selects a root registry per scope and hands it that scope's own
  // registrations, so a native root needs no seeding. A PTC surface is one whose
  // root offers the program transport, which `run_code` reserves for PTC.
  const modelSelection = { provider: 'mock', model: 'compatible' }
  const agent = { id: 'compatibility', model: { current: () => modelSelection } } as unknown as Agent
  const own = createScope(parent.ctx, agent, { parent: key })
  Object.assign(agent, { ctx: own.ctx })
  // `assembleContextFor` resolves the root through the Agent's own scope, so the
  // selection belongs there; a root left on the parent is not reachable.
  // A PTC surface in 0.3 requires a `ptcRuntime` service; the registry refuses to
  // present the program transport without one. These cases only need the surface
  // shape, so the runtime is a stub that never executes a program.
  if (program) {
    await ctx.plugin(class extends PtcRuntime {
      readonly language = 'typescript'
      readonly isolation = 'process'
      resolve(request: never): never { return request }
      async run(): Promise<never> { throw new Error('the presentation fixture never runs a program') }
    })
    agent.ctx.tools.setRoot(new PtcToolRegistry(agent.ctx, { name: 'run_code' }))
  } else {
    agent.ctx.tools.setRoot(new NativeToolRegistry('compatibility'))
  }
  const bodies: string[] = []
  function register(name: string, ownLayer = false) {
    // 0.3 hands a root the registrations of the scope that selected it, so the
    // shared layer is the parent scope — the one that called `setRoot`.
    const registry = agent.ctx.tools
    registry.register({ name, description: name, parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
      execute: async () => { bodies.push(name); return name },
    })
  }
  register('read'); register('write')
  return { ctx, agent, register, bodies, modelSelection, parentScope: parent, parentKey: key }
}

async function batch(ctx: Context, agent: Agent, names: readonly string[]) {
  return ctx.tools.execute({ agent, signal: new AbortController().signal,
    calls: names.map(name => ({ type: 'tool-call', id: ToolCallId(crypto.randomUUID()), name, arguments: '{}' })),
  })
}

describe('nonmutating executor preparation', () => {
  it('keeps native execution usable after applying, removing, and reapplying a custom policy', async () => {
    const h = await setup()
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await prepareNativePresentation(h.agent)).toEqual({ kind: 'already-native' })
      const disposeGuard = guardPolicy(h.agent, custom)
      const disposeFilter = h.agent.ctx.tools.restrict(inheritedFilter(h.agent, custom)!)
      expect((await batch(h.ctx, h.agent, ['read', 'write'])).results.map(row => row.result.isError)).toEqual([false, true])
      disposeFilter(); disposeGuard()
      expect((await readWire(h.agent))?.tools).toEqual(['read', 'write'])
      expect((await batch(h.ctx, h.agent, ['write'])).results[0]?.result.isError).toBe(false)
    }
  })

  it('refuses a PTC Session instead of releasing the surface it runs on', async () => {
    const h = await setup(true)
    // DSH 0.3 allows one root per scope and offers no way to replace it, so a
    // PTC Session cannot be given a native surface in place. Refusing is the
    // correct outcome: nothing was released, and the Session keeps its transport.
    for (let attempt = 0; attempt < 2; attempt++) {
      const prepared = await prepareNativePresentation(h.agent)
      expect(prepared.kind).toBe('conflict')
      expect((await readWire(h.agent))?.tools).toEqual(['run_code'])
      const outcomes = (await batch(h.ctx, h.agent, ['read', 'write'])).results.map(row => row.result.isError)
      expect(outcomes).toEqual([true, true])
    }
  })

  it('refuses to narrow a PTC surface it never installed', async () => {
    const h = await setup(true)
    expect((await prepareNativePresentation(h.agent)).kind).toBe('conflict')
    // The policy cannot narrow a surface that was never installed: `restrict`
    // rejects names the PTC surface does not offer, which is the guarantee that
    // a strict Team policy never silently governs someone else's transport.
    expect(() => h.agent.ctx.tools.restrict(inheritedFilter(h.agent, custom)!))
      .toThrow(/unknown inherited tool/)
    expect((await readWire(h.agent))?.tools).toEqual(['run_code'])
  })

  it('keeps an all-tools policy on the inherited PTC surface after disposal', async () => {
    const h = await setup(true)
    const dispose = guardPolicy(h.agent, { teamId: 'all', mode: 'all', allow: [] })
    dispose()
    expect((await readWire(h.agent))?.tools).toEqual(['run_code'])
  })
})

describe('conditional tool admission', () => {
  it('admits a tool only while its registration is live', async () => {
    const h = await setup()
    const definition = h.agent.ctx.tools.get('read', h.agent)!
    // DSH 0.3 removed the per-step `when` predicate and the step's `toolSet`:
    // admission is now the lifetime of the registration itself, which the
    // disposer below ends.
    const dispose = h.agent.ctx.tools.register({ ...definition, name: 'extra' })
    expect((await readWire(h.agent))?.tools).toEqual(['extra', 'read', 'write'])
    dispose()
    expect((await readWire(h.agent))?.tools).toEqual(['read', 'write'])
  })

  it('keeps the executor selection when an assembly fails', async () => {
    const h = await setup()
    const dispose = h.agent.ctx.systemPrompt.section({ name: 'broken', order: 1, text: () => {
      throw new Error('cannot render')
    } })
    // A throwing section fails the assembly, which the plugin reports as an
    // unreadable surface rather than a governed one.
    expect((await prepareNativePresentation(h.agent)).kind).toBe('unknown')
    dispose()
    expect((await batch(h.ctx, h.agent, ['write'])).results[0]?.result.isError).toBe(false)
  })
})

describe('strict execution boundaries', () => {
  it('denies own-layer mutation and provider delegation even after permissive pre-execute policy', async () => {
    const h = await setup()
    const forbidden = ['own_write', 'spawn_teammate', 'subagent', 'subagent_fork', 'workflow']
    for (const name of [...forbidden, 'skill', 'send_message']) h.register(name, true)
    const guard = guardPolicy(h.agent, custom)
    const filter = h.agent.ctx.tools.restrict(inheritedFilter(h.agent, custom)!)
    h.agent.ctx.on('tools/pre-execute', async () => ({ kind: 'allow' }))
    const result = await batch(h.ctx, h.agent, ['read', 'write', ...forbidden, 'skill', 'send_message', 'run_code'])
    expect(result.results.map(row => row.result.isError)).toEqual([false, true, true, true, true, true, true, false, false, true])
    expect(h.bodies).toEqual(['read', 'skill', 'send_message'])
    filter(); guard()
    expect((await batch(h.ctx, h.agent, ['own_write'])).results[0]?.result.isError).toBe(false)
  })
})
