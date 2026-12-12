/**
 * Plugin-level advisor wiring: a reload must leave no registration behind.
 *
 * The advisor tool registers through `agent.ctx`, whose lifetime outlives the
 * plugin fiber. That is exactly the shape that leaks across a hot reload: the
 * Agent survives, so a registration the teardown forgot stays visible, and the
 * next activation's registration shadows it without either disposer being
 * reachable. These cases mount the real `apply` in a disposable fiber, the way
 * the Loader does, and assert the tool appears and disappears with it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import { apply, inject } from '../src/index.ts'
import { CONSULT_ADVISOR_TOOL } from '../src/advisor/tool.ts'
import type { AdvisorEntry, TeamPreset } from '../src/types.ts'
import type { Config } from '../src/config.ts'
import { mountSubagentDouble } from './fixtures/plugin-harness.ts'
import { team } from './fixtures/team-presets.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  vi.restoreAllMocks()
})

/** Writable stand-in for one volatile Config reference. */
function volatileRef<T>(initial: T): { ref: { get: () => T }; set: (next: T) => void } {
  let current = initial
  return { ref: { get: () => current }, set: (next) => { current = next } }
}

/** The general text advisor, enabled on a route the scripted adapter answers. */
const ADVISOR: AdvisorEntry = {
  provider: 'mock',
  model: 'advisor-model',
  thinkingEffort: '',
  enabled: true,
}

/** Let queued edges settle: application jobs and the settings rewrite are async. */
async function settle(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  }
}

/**
 * Compose the services `apply` reads, with the advisor gate and members set.
 *
 * There is no deployment-wide advisor switch any more: whether the capability
 * exists is decided by the per-kind record alone, so a case that wants it off
 * hands in a kind entry that is disabled or has an incomplete route.
 * @param gateSessions - Sessions whose Advisory gate is switched on.
 * @param mode - how consultation joins the work.
 * @param advisors - the per-kind record; the general text advisor by default.
 * @returns the context, the live config, and the two mutable references.
 */
async function setup(
  gateSessions: readonly string[] = ['s1'],
  mode: 'tool' | 'proactive' = 'tool',
  advisors: Record<string, AdvisorEntry> = { 'general-text': ADVISOR },
) {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  const teamsRef = volatileRef<TeamPreset[]>([team([])])
  const selectionsRef = volatileRef([])
  const seededRef = volatileRef<string[]>([])
  const advisoryRef = volatileRef<string[]>([...gateSessions])
  const advisorsRef = volatileRef<Record<string, AdvisorEntry>>({ ...advisors })
  ctx.provide('agentTeams', {})
  mountSubagentDouble(ctx, { providers: [] })
  ctx.provide('settings', {
    configure: vi.fn(() => () => {}),
    update: vi.fn(async () => {}),
    describe: () => [{ ns: 'agent-team-presets', revision: 0 }],
  })
  const config = {
    teams: teamsRef.ref,
    selections: selectionsRef.ref,
    seededDefaults: seededRef.ref,
    advisorySessions: advisoryRef.ref,
    advisors: advisorsRef.ref,
    advisoryMode: { get: () => mode },
    freshProvider: 'spawn',
    forkProvider: 'fork',
  } as unknown as Config
  return { ctx, config, advisoryRef, advisorsRef }
}

/** Activate the plugin in its own fiber, so the test disposes it as the Loader would. */
async function mount(ctx: Context, config: Config) {
  return await ctx.plugin(Object.assign((inner: Context) => { apply(inner, config) }, { inject }))
}

describe('advisor tool across a plugin reload', () => {
  it('installs for a gated Session and removes itself on teardown', async () => {
    const { ctx, config } = await setup(['s1'])
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const fiber = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()
    await fiber.dispose()
    // The Agent outlives the fiber: this is the assertion a leaked registration fails.
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()
    await handle.dispose()
  })

  it('leaves no registration behind when a reload mounts a second time', async () => {
    const { ctx, config } = await setup(['s1'])
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const first = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()
    await first.dispose()

    const second = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()
    await second.dispose()
    // A leaked first registration would still answer here, forever.
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()
    await handle.dispose()
  })

  it('does not offer the tool while the Session gate is closed', async () => {
    const { ctx, config, advisoryRef } = await setup([])
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const fiber = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()

    // Opening the gate adds the tool without a remount, and closing removes it.
    advisoryRef.set(['s1'])
    ctx.emit('loader/volatile-update', [['advisorySessions']])
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()
    advisoryRef.set([])
    ctx.emit('loader/volatile-update', [['advisorySessions']])
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()

    await fiber.dispose()
    await handle.dispose()
  })
})

describe('advisor tool and consultation mode', () => {
  it('offers the on-demand tool in tool mode', async () => {
    const { ctx, config } = await setup(['s1'], 'tool')
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const fiber = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()
    await fiber.dispose()
    await handle.dispose()
  })

  it('hides the on-demand tool in proactive mode, where the Runtime does the asking', async () => {
    const { ctx, config } = await setup(['s1'], 'proactive')
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const fiber = await mount(ctx, config)
    await settle()
    // The two modes are mutually exclusive: proactive means the Runtime asks, so
    // the Agent must not also hold the tool.
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()
    await fiber.dispose()
    await handle.dispose()
  })

  it('offers nothing while no kind is enabled with a complete route, even with the Session gate on', async () => {
    // The per-kind record is the only switch there is: with every kind off the
    // capability does not exist, so an open Session gate cannot create it.
    const { ctx, config, advisorsRef } = await setup(['s1'], 'tool', {
      'general-text': { ...ADVISOR, enabled: false },
    })
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const fiber = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()

    // Switching one kind on is what makes the tool appear, without a remount.
    advisorsRef.set({ 'general-text': ADVISOR })
    ctx.emit('loader/volatile-update', [['advisors']])
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()

    // An incomplete route is as good as off: the kind has no model to answer.
    advisorsRef.set({ 'general-text': { ...ADVISOR, model: '' } })
    ctx.emit('loader/volatile-update', [['advisors']])
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()

    await fiber.dispose()
    await handle.dispose()
  })

  it('adds and removes the tool as the mode changes, without a remount', async () => {
    const { ctx, config } = await setup(['s1'], 'tool')
    const handle = await ctx.agents.create({ sessionId: SessionId('s1'), agentOptions: { provider: 'mock', model: 'mock' } })
    const fiber = await mount(ctx, config)
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()

    // Switch to proactive: the Runtime takes over and the tool must go away.
    ;(config as unknown as { advisoryMode: { get: () => 'tool' | 'proactive' } }).advisoryMode = { get: () => 'proactive' }
    ctx.emit('loader/volatile-update', [['advisoryMode']])
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeUndefined()

    // And back: the tool returns on the same live Agent.
    ;(config as unknown as { advisoryMode: { get: () => 'tool' | 'proactive' } }).advisoryMode = { get: () => 'tool' }
    ctx.emit('loader/volatile-update', [['advisoryMode']])
    await settle()
    expect(ctx.tools.get(CONSULT_ADVISOR_TOOL, handle.agent)).toBeDefined()

    await fiber.dispose()
    await handle.dispose()
  })
})
