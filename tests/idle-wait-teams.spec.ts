/**
 * Two Teams running at the same time, sharing one Watchdog.
 *
 * The single-Team tests prove a decision is right. This file proves the
 * decisions do not leak between Teams: each Leader is woken for its own state,
 * each is woken exactly once, and tearing one Team down leaves the other
 * working. A detector that keyed anything globally would pass every earlier test
 * and fail here, which is why the isolation is measured rather than argued.
 *
 * The waits here are short by design — the detector wakes a Leader as soon as it
 * finds the team stuck — so these tests assert on the delivered messages and the
 * settled results rather than on the transient mid-wait state.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AgentLoop } from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from './fixtures/agent-loop-testkit.ts'
import { apply as mountSubagentControl } from '@deepseek-ai/dsh-tool-subagent-control'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TeamTaskView } from '@deepseek-ai/dsh-agent-team'
import { SessionId } from '@deepseek-ai/dsh-session'
import { registerWaitObserver } from '../src/idle-wait.ts'
import { registerIdleWaitNotice } from '../src/idle-wait-notice.ts'
import type { PresetMemberView } from '../src/team-runtime.ts'
import { executeTool } from './fixtures/execute-tool.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx[Symbol.asyncDispose]?.()
})

/** Mount one runtime that owns a real `wait_agent`. */
async function mount(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop)
  mountSubagentControl(ctx, {})
  return ctx
}

/** Create one live Session root that will act as a Team Leader. */
async function createLeader(ctx: Context, id: string): Promise<{ agent: Agent; dispose(): Promise<void> }> {
  const handle = await ctx.agents.create({
    sessionId: SessionId(id),
    agentOptions: { provider: 'mock', model: 'mock' },
  })
  return {
    agent: handle.agent,
    dispose: () => (handle as unknown as { dispose(): Promise<void> }).dispose(),
  }
}

/** A member row in the state the detector reads. */
function member(id: string, status: PresetMemberView['status']): PresetMemberView {
  return { id, name: id, role: 'teammate', status } as PresetMemberView
}

/** One task on a Team's board. */
function task(id: string, status: TeamTaskView['status'], ready = true): TeamTaskView {
  return {
    id, revision: 1, subject: `task ${id}`, description: '', status,
    blockedBy: [], writeScopes: [], ready: status === 'pending' && ready,
  } as unknown as TeamTaskView
}

/** Park one Leader on the real `wait_agent`, returning its settlement. */
function park(ctx: Context, agent: Agent, callId: string): Promise<{ isError?: boolean }> {
  return executeTool(ctx, {
    callId: callId as never,
    name: 'wait_agent',
    arguments: { timeout_ms: 30_000 },
    agent,
    signal: new AbortController().signal,
  }) as unknown as Promise<{ isError?: boolean }>
}

/**
 * Record every notice delivered to one Leader.
 *
 * The steered message is consumed by the wait it wakes, so the inbox no longer
 * holds it once the tool settles. The delivery edge itself is the durable fact,
 * so a spy on `steer` is what these tests read.
 */
function watchSteer(agent: Agent): { texts(): string[] } {
  const delivered: string[] = []
  const original = agent.steer.bind(agent)
  vi.spyOn(agent as unknown as { steer(m: unknown): void }, 'steer')
    .mockImplementation((message: unknown) => {
      const typed = message as { source: { kind: string }; content: { type: string; text?: string }[] }
      if (typed.source.kind === 'team-watchdog') {
        delivered.push(typed.content.flatMap(part => (part.type === 'text' && part.text !== undefined ? [part.text] : [])).join('\n'))
      }
      return original(message as never)
    })
  return { texts: () => delivered }
}

describe('two Teams under one Watchdog', () => {
  it('wakes each Leader for its own state, exactly once, without crossing over', async () => {
    const ctx = await mount()
    const alphaRef = await createLeader(ctx, 'team-alpha')
    const betaRef = await createLeader(ctx, 'team-beta')
    const alpha = alphaRef.agent
    const beta = betaRef.agent
    const alphaSteer = watchSteer(alpha)
    const betaSteer = watchSteer(beta)

    // Alpha finished its work; beta still holds one task nobody picked up. The
    // two boards must produce two different notices.
    const boards = new Map<Agent, readonly TeamTaskView[]>([
      [alpha, [task('a1', 'completed')]],
      [beta, [task('b1', 'pending')]],
    ])
    const waits = registerWaitObserver(ctx, { onChange: (_call, changed) => notice.check(changed) })
    const notice = registerIdleWaitNotice(ctx, {
      enabled: () => true,
      waitOf: candidate => waits.waitOf(candidate),
      parked: () => waits.waiting.map(call => call.agent),
      members: () => [member('worker', 'inactive')],
      tasks: leaderAgent => boards.get(leaderAgent),
      leads: () => true,
    })

    const [alphaResult, betaResult] = await Promise.all([
      park(ctx, alpha, 'alpha-wait'),
      park(ctx, beta, 'beta-wait'),
    ])

    // Neither wait burned its timeout: both were settled by their own notice.
    expect(alphaResult.isError).toBeFalsy()
    expect(betaResult.isError).toBeFalsy()

    const alphaNotices = alphaSteer.texts()
    const betaNotices = betaSteer.texts()
    // Exactly one wake-up per Team, and the right one for each state.
    expect(alphaNotices).toHaveLength(1)
    expect(betaNotices).toHaveLength(1)
    expect(alphaNotices[0]).toContain('Summarize the results')
    expect(betaNotices[0]).toContain('assign the open tasks')
    // No crossover: alpha's inbox never carries beta's advice, and vice versa.
    expect(alphaNotices[0]).not.toContain('assign the open tasks')
    expect(betaNotices[0]).not.toContain('Summarize the results')

    waits.dispose()
    notice.dispose()
  })

  it('keeps one Team working after the other is torn down', async () => {
    const ctx = await mount()
    const doomedRef = await createLeader(ctx, 'team-doomed')
    const survivorRef = await createLeader(ctx, 'team-survivor')
    const doomed = doomedRef.agent
    const survivor = survivorRef.agent
    const survivorSteer = watchSteer(survivor)

    let survivorTasks: readonly TeamTaskView[] = [task('s1', 'pending')]
    const waits = registerWaitObserver(ctx, { onChange: (_call, changed) => notice.check(changed) })
    const notice = registerIdleWaitNotice(ctx, {
      enabled: () => true,
      waitOf: candidate => waits.waitOf(candidate),
      parked: () => waits.waiting.map(call => call.agent),
      members: () => [member('worker', 'inactive')],
      tasks: leaderAgent => (leaderAgent === survivor ? survivorTasks : [task('d1', 'pending')]),
      leads: () => true,
    })

    const survivorWait = park(ctx, survivor, 'survivor-wait')
    // The doomed Team is woken too, then removed while its Leader is still parked.
    const doomedWait = park(ctx, doomed, 'doomed-wait').catch(() => undefined)

    // Tear the doomed Team down the way a Team change does: drop its records, then
    // dispose its Agent. Its wait is expected to fail; that is not a defect.
    notice.forget(doomed)
    await doomedRef.dispose()
    await doomedWait
    await expect.poll(() => ctx.agents.get(doomed.id)).toBeUndefined()

    // The survivor is untouched: still parked, still judged, still woken exactly
    // once, and the notice is the one its own board justifies.
    await survivorWait
    expect(survivorSteer.texts()).toHaveLength(1)
    expect(survivorSteer.texts()[0]).toContain('assign the open tasks')

    // The survivor can still be woken by a later wait. This is what proves the
    // teardown of the other Team removed only its own records: a fresh wait on
    // the survivor is observed, judged, and answered again.
    // DSH 0.3 keeps the steering message queued until a turn claims it, and a
    // Leader with pending input is deliberately not steered again. Draining that
    // batch is what makes this second wait a fresh judgement.
    survivor.inbox.claim('next-turn', 2)
    survivorTasks = [task('s1', 'completed')]
    await park(ctx, survivor, 'survivor-again')
    expect(survivorSteer.texts()).toHaveLength(2)
    expect(survivorSteer.texts()[1]).toContain('Summarize the results')

    waits.dispose()
    notice.dispose()
  }, 20000)
})
