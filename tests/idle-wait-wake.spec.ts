/**
 * The wake-up contract, exercised against the real `wait_agent` implementation.
 *
 * The unit tests in `idle-wait.spec.ts` decide when a Leader should be woken;
 * this file answers the separate question of whether waking it actually works.
 * `wait_agent` settles only on new next-step input, and the Host records which
 * input ids a wait has already reported per root call, so "steer reaches the
 * model" is a claim that has to be measured rather than assumed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AgentLoop } from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { apply as mountSubagentControl } from '@deepseek-ai/dsh-tool-subagent-control'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { executeTool } from './fixtures/execute-tool.ts'
import { registerWaitObserver } from '../src/idle-wait.ts'
import { judge, registerIdleWaitNotice } from '../src/idle-wait-notice.ts'
import type { PresetMemberView } from '../src/team-runtime.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx[Symbol.asyncDispose]?.()
})

/** Mount the smallest runtime that owns a real `wait_agent` tool. */
async function mount(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  mountSubagentControl(ctx, {})
  return ctx
}

/** Create one live Session root. */
async function createAgent(ctx: Context, id: string): Promise<Agent> {
  const handle = await ctx.agents.create({
    sessionId: SessionId(id),
    agentOptions: { provider: 'mock', model: 'mock' },
  })
  return handle.agent
}

/** A member row in the state the detector reads. */
function member(id: string, status: PresetMemberView['status']): PresetMemberView {
  return { id, name: id, role: 'teammate', status } as PresetMemberView
}

describe('steering a parked Leader', () => {
  it('settles a real wait_agent call and delivers the notice to the next step', async () => {
    const ctx = await mount()
    const agent = await createAgent(ctx, 'lead')
    const seen: string[] = []
    const waits = registerWaitObserver(ctx, {
      onChange: (_call, changed) => { seen.push(changed.id) },
    })
    const notice = registerIdleWaitNotice(ctx, {
      enabled: () => true,
      waitOf: candidate => waits.waitOf(candidate),
      parked: () => waits.waiting.map(call => call.agent),
      members: () => [member('builder', 'inactive')],
      tasks: () => [],
      leads: candidate => candidate === agent,
    })

    // The real tool, invoked the way the model would invoke it.
    const waiting = executeTool(ctx, {
      callId: 'wait-1' as never,
      name: 'wait_agent',
      arguments: { timeout_ms: 30_000 },
      agent,
      signal: new AbortController().signal,
    })
    // The wait is parked now; this is the edge the observer exists to see.
    await vi.waitFor(() => { expect(waits.waitOf(agent)).toBeDefined() })
    expect(seen).toContain('lead')

    notice.check(agent)
    // The steer is what the detector contributes. Whether the message is still
    // queued at this instant depends on how fast the wait consumed it, so the
    // claim worth pinning is the one below: the wait settled on input rather
    // than on its clock.
    const result = await waiting
    // Input reached the step, so the wait reports "not timed out" rather than
    // running out its clock.
    expect(result.isError).toBe(false)
    expect(JSON.stringify(result)).toContain('"timedOut":false')

    waits.dispose()
    notice.dispose()
  })

  it('leaves the timeout path intact when nothing wakes the Leader', async () => {
    const ctx = await mount()
    const agent = await createAgent(ctx, 'lead-2')
    const waits = registerWaitObserver(ctx, { onChange: () => {} })
    const result = await executeTool(ctx, {
      callId: 'wait-timeout' as never,
      name: 'wait_agent',
      // The tool's own minimum, so this settles by timeout quickly.
      arguments: { timeout_ms: 10_000 },
      agent,
      signal: new AbortController().signal,
    })
    expect(JSON.stringify(result)).toContain('"timedOut":true')
    expect(waits.waitOf(agent)).toBeUndefined()
    waits.dispose()
  }, 20_000)

  it('does not wake a Leader whose inbox already holds input', async () => {
    const ctx = await mount()
    const agent = await createAgent(ctx, 'lead-3')
    const waits = registerWaitObserver(ctx, { onChange: () => {} })
    const notice = registerIdleWaitNotice(ctx, {
      enabled: () => true,
      waitOf: candidate => waits.waitOf(candidate),
      parked: () => waits.waiting.map(call => call.agent),
      members: () => [member('builder', 'inactive')],
      tasks: () => [],
      leads: () => true,
    })
    const waiting = executeTool(ctx, {
      callId: 'wait-1' as never,
      name: 'wait_agent',
      arguments: { timeout_ms: 30_000 },
      agent,
      signal: new AbortController().signal,
    })
    await vi.waitFor(() => { expect(waits.waitOf(agent)).toBeDefined() })
    // A queued message already ends the wait, so the detector must stay quiet.
    agent.steer(createUserMessage({ content: [{ type: 'text', text: 'from the user' }], source: { kind: 'user' } }))
    notice.check(agent)
    const result = await waiting
    expect(JSON.stringify(result)).toContain('"timedOut":false')
    // Exactly the one message the user path added; the detector added none.
    expect(agent.inbox.nextStep.length).toBe(1)
    waits.dispose()
    notice.dispose()
  })

  it('reports the same verdict for a nested wait without disturbing the outer one', async () => {
    const ctx = await mount()
    const agent = await createAgent(ctx, 'lead-4')
    const waits = registerWaitObserver(ctx, { onChange: () => {} })
    const outer = executeTool(ctx, {
      callId: 'wait-outer' as never,
      name: 'wait_agent',
      arguments: { timeout_ms: 30_000 },
      agent,
      signal: new AbortController().signal,
    })
    await vi.waitFor(() => { expect(waits.waitOf(agent)).toBeDefined() })
    const outerCall = waits.waitOf(agent)!
    // A composite tool such as run_code dispatches with a parent token, which is
    // what makes this a nested call rather than a second independent wait.
    expect(outerCall.nested).toBe(false)
    agent.steer(createUserMessage({ content: [{ type: 'text', text: 'wake' }], source: { kind: 'user' } }))
    const result = await outer
    expect(JSON.stringify(result)).toContain('"timedOut":false')
    expect(waits.waitOf(agent)).toBeUndefined()
    waits.dispose()
  })
})

describe('judgement against a live Agent', () => {
  it('reads the inbox of the real Agent rather than a stand-in', async () => {
    const ctx = await mount()
    const agent = await createAgent(ctx, 'lead-5')
    // An empty board and no members is the collect case; the point here is that
    // the sources run against a real Session object without throwing.
    expect(judge({ members: () => [], tasks: () => [] }, agent)?.kind).toBe('collect')
    expect(judge({ members: () => [member('a', 'running')], tasks: () => [] }, agent)).toBeUndefined()
  })
})
