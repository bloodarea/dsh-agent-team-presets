/**
 * Integration coverage for the failure notice the Watchdog steers to a Team
 * captain when a member fails.
 *
 * These tests deliberately stay at the seam the Watchdog itself is built on: a
 * captain Agent that records whatever it is steered, a member whose Host-side
 * lifecycle edges are replayed through the real `agent/error`, `session/event`,
 * `subagent/start` and `subagent/end` events, and the real
 * `registerTeamWatchdog`. That way every notice asserted here was produced by
 * the production path `agent/error`/`turn/end` -> `describeFailure` ->
 * `recoveryOf` -> `FailureLedger` -> `captain.steer`, not by a reimplementation
 * of the classification.
 *
 * The notice body is "heading + JSON diagnostics + guidance". The assertions
 * locate the one JSON line that follows the heading, parse it, and check the
 * classification, budget state, and redaction fields the Leader actually reads.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { TeamTaskView } from '@deepseek-ai/dsh-agent-team'
import { registerTeamWatchdog } from '../src/team-watchdog.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) {
    try { await ctx.fiber.dispose() } catch { /* teardown races are not failures */ }
  }
})

/** One applied Team identity, as the Watchdog reads it. */
interface Team {
  readonly id: string
  readonly name: string
}

/** The provider facts one replayed member failure carries. */
interface Failure {
  readonly code: string
  readonly message: string
  readonly status?: number
  readonly providerRetryAfterMs?: number
}

/** The diagnostic JSON embedded in a failure notice. */
interface FailureDiagnostic {
  readonly taskId: string
  readonly failureType: string
  readonly failureClass: string
  readonly recoveryAction: string
  readonly attempts: number
  readonly budgetExhausted: boolean
  readonly httpStatus?: number
  readonly retryAfterMs?: number
  readonly code: string
  readonly description: string
}

/** Pull the plain text out of one steered user message. */
function noticeText(message: UserMessage): string {
  return message.content
    .flatMap(part => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
    .join('\n')
}

/**
 * Parse the diagnostic JSON out of one failure notice.
 *
 * The body starts with a one-line heading, then the JSON, then the guidance, so
 * the JSON is exactly the line after the heading. Failure notices are told
 * apart from idle-wait notices (which share the `[Team Watchdog]` prefix) by the
 * "Subagent execution needs attention" heading text.
 * @param text - the full notice body.
 * @returns the parsed diagnostic object.
 */
function diagnosticOf(text: string): FailureDiagnostic {
  expect(text).toContain('Subagent execution needs attention')
  const lines = text.split('\n')
  const heading = lines.findIndex(line => line.startsWith('[Team Watchdog]') && line.includes('Subagent execution needs attention'))
  expect(heading).toBeGreaterThanOrEqual(0)
  const jsonLine = lines[heading + 1]
  expect(jsonLine, `no JSON line after heading in: ${text}`).toBeDefined()
  return JSON.parse(jsonLine!) as FailureDiagnostic
}

/** A captain Agent that records every notice it is steered. */
interface FakeCaptain {
  readonly agent: Agent
  /** Every steered message, in delivery order. */
  readonly steered: UserMessage[]
  /** The failure diagnostics delivered to this captain, in order. */
  diagnostics(): FailureDiagnostic[]
}

/** A member Agent whose Host edges are driven by the test. */
interface FakeMember {
  readonly agent: Agent
  readonly session: { id: SessionId; header: Record<string, unknown>; isOwnSeq(seq: number): boolean }
  /** Change the model route the member is reported to run on. */
  setRoute(provider: string): void
}

/** The context, its Watchdog, and the factories one test uses. */
interface Harness {
  readonly ctx: Context
  readonly watchdog: ReturnType<typeof registerTeamWatchdog>
  captain(id: string, team: Team): FakeCaptain
  member(captain: FakeCaptain, id: string, provider: string): FakeMember
  board(captainId: string, tasks: readonly TeamTaskView[]): void
  /** Deliver one failed turn for a member through the real error edges. */
  fail(member: FakeMember, failure: Failure, time: number): void
  /** Attach a member with a start edge before a non-error stop reason. */
  start(member: FakeMember): void
  /** End a member's turn normally (a clean stop reason). */
  endCompleted(member: FakeMember, time: number): void
  /** End a member with an arbitrary stop reason. */
  end(member: FakeMember, stopReason: string): void
}

/**
 * Build a minimal, fully controlled Watchdog harness.
 *
 * `agents` and `subagents` are the only Host services the Watchdog touches on
 * this path, so providing exactly those keeps the test about the notice rather
 * than the whole runtime. The captain is a real object with a `steer` spy; the
 * member exposes the `session`/`model` surface `runOf` and `routeOf` read.
 * @returns the harness handed to each case.
 */
function createHarness(): Harness {
  const ctx = new Context()
  contexts.push(ctx)

  const agents = new Map<string, Agent>()
  const roots = new Map<string, Agent>()
  const names = new Map<string, { self: string; parent?: string }>()
  const teams = new Map<string, Team>()
  const boards = new Map<string, readonly TeamTaskView[]>()

  ctx.provide('agents', {
    get: (id: string) => agents.get(String(id)),
    list: () => [...agents.values()],
  })
  ctx.provide('subagents', {
    rootOf: (agent: Agent) => roots.get(String(agent.id)) ?? agent,
    namesOf: (agent: Agent) => names.get(String(agent.id)) ?? { self: 'lead' },
    list: () => [],
    resolveMaxDepth: () => 2,
    interrupt: () => {},
    drainDescendants: async () => {},
  })

  const watchdog = registerTeamWatchdog(ctx, {
    enabled: () => true,
    teamOf: captain => teams.get(String(captain.id)),
    // The idle-wait detector is part of the same registration but never fires
    // here: no wait edge is produced, so its member/task readers stay untouched.
    members: () => [],
    tasks: leader => boards.get(String(leader.id)),
    waitOf: () => undefined,
    parked: () => [],
    leads: agent => teams.has(String(agent.id)),
  })

  let seq = 0
  const nextSeq = (): number => ++seq

  function captain(id: string, team: Team): FakeCaptain {
    const steered: UserMessage[] = []
    const steer = vi.fn((message: UserMessage) => { steered.push(message) })
    const agent = {
      id: SessionId(id),
      steer,
      inbox: { nextStep: [], nextTurn: [] },
    } as unknown as Agent
    agents.set(id, agent)
    teams.set(id, team)
    return {
      agent,
      steered,
      diagnostics: () => steered
        .filter(message => (message.source as { kind?: string }).kind === 'team-watchdog')
        .map(message => noticeText(message))
        .filter(text => text.includes('Subagent execution needs attention'))
        .map(diagnosticOf),
    }
  }

  function member(captainRef: FakeCaptain, id: string, provider: string): FakeMember {
    let routeProvider = provider
    const session = {
      id: SessionId(id),
      header: {
        id: SessionId(id),
        origin: 'subagent',
        parentSession: captainRef.agent.id,
      },
      isOwnSeq: () => true,
    }
    const agent = {
      id: SessionId(id),
      session,
      status: 'running',
      inbox: { nextStep: [], nextTurn: [] },
      model: { current: () => ({ provider: routeProvider, model: 'shared-model' }) },
    } as unknown as Agent
    agents.set(id, agent)
    roots.set(id, captainRef.agent)
    names.set(id, { self: 'worker', parent: 'lead' })
    return { agent, session, setRoute: (nextProvider) => { routeProvider = nextProvider } }
  }

  function board(captainId: string, tasks: readonly TeamTaskView[]): void {
    boards.set(captainId, tasks)
  }

  function start(memberRef: FakeMember): void {
    ctx.emit('subagent/start', {
      id: memberRef.agent.id,
      runId: undefined,
      parentSessionId: memberRef.session.header.parentSession,
      local: true,
    } as never)
  }

  function fail(memberRef: FakeMember, failure: Failure, time: number): void {
    // A failed turn carries the provider facts on the error reason; the Watchdog
    // records them as the member's turn-end failure. Ending the subagent then
    // routes through `describeFailure` -> `recoveryOf` -> `note`.
    ctx.emit('session/event', memberRef.session as never, {
      type: 'turn/end',
      seq: nextSeq(),
      time,
      data: { reason: { kind: 'error', error: failure } },
    } as never)
    ctx.emit('subagent/end', {
      id: memberRef.agent.id,
      runId: undefined,
      stopReason: 'error',
    } as never)
  }

  function endCompleted(memberRef: FakeMember, time: number): void {
    ctx.emit('session/event', memberRef.session as never, {
      type: 'turn/end',
      seq: nextSeq(),
      time,
      data: { reason: { kind: 'completed' } },
    } as never)
  }

  function end(memberRef: FakeMember, stopReason: string): void {
    ctx.emit('subagent/end', {
      id: memberRef.agent.id,
      runId: undefined,
      stopReason,
    } as never)
  }

  return { ctx, watchdog, captain, member, board, fail, start, endCompleted, end }
}

/** One in-progress task on a Team's board, owned by a given member. */
function ownedTask(id: string, ownerId: string): TeamTaskView {
  return {
    id, revision: 1, subject: `task ${id}`, description: '',
    status: 'in_progress', blockedBy: [], writeScopes: [], ready: false,
    ownerId,
  } as unknown as TeamTaskView
}

describe('Team Watchdog failure notice', () => {
  it('carries the resource-exhaustion classification into the notice', () => {
    // A quota failure must reach the Leader labeled as resource exhaustion, not
    // as a generic error, so the Leader knows a plain retry cannot help.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, { code: 'QUOTA', message: 'the account quota is exhausted' }, 1_000)

    const [diagnostics] = alpha.diagnostics()
    expect(diagnostics).toBeDefined()
    expect(diagnostics).toMatchObject({
      taskId: 'task-alpha',
      failureType: 'error',
      failureClass: 'resource-exhaustion',
      // A first quota failure is what tells the Leader to look for its own
      // route, so the notice must carry the takeover advice, not a retry.
      recoveryAction: 'leader-takeover',
      attempts: 1,
      budgetExhausted: false,
    })
  })

  it('keeps an HTTP 5xx task delegated and retries the same route', () => {
    // An upstream 503 is the provider's fault, not the task's, so the guidance
    // must tell the Leader to keep the work delegated and retry the same route.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, { code: 'UPSTREAM_UNKNOWN', message: 'gateway returned 503', status: 503 }, 1_000)

    const [diagnostics] = alpha.diagnostics()
    expect(diagnostics).toMatchObject({
      failureClass: 'transient-upstream',
      recoveryAction: 'retry-same',
      httpStatus: 503,
      budgetExhausted: false,
    })
    const body = noticeText(alpha.steered.find(message => noticeText(message).includes('Subagent execution needs attention'))!)
    expect(body).toContain('Keep the task delegated')
  })

  it('switches route on the second same-task transient failure', () => {
    // Once one route has already failed for the same task, an identical retry is
    // not honest, so the second notice must advise a route change.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, { code: 'UPSTREAM_UNKNOWN', message: 'first 503', status: 503 }, 1_000)
    worker.setRoute('route-b')
    h.fail(worker, { code: 'UPSTREAM_UNKNOWN', message: 'second 503', status: 502 }, 2_000)

    const notices = alpha.diagnostics()
    expect(notices).toHaveLength(2)
    expect(notices[0]).toMatchObject({ recoveryAction: 'retry-same', attempts: 1 })
    expect(notices[1]).toMatchObject({
      failureClass: 'transient-upstream',
      recoveryAction: 'switch-route',
      attempts: 2,
      budgetExhausted: false,
    })
  })

  it('reports an exhausted transient budget as budgetExhausted and stop-and-report', () => {
    // The transient budget is two attempts; the third failure spends it, and the
    // notice must say the budget is exhausted and stop retrying.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, { code: 'UPSTREAM_UNKNOWN', message: 'first', status: 503 }, 1_000)
    worker.setRoute('route-b')
    h.fail(worker, { code: 'UPSTREAM_UNKNOWN', message: 'second', status: 503 }, 2_000)
    worker.setRoute('route-c')
    h.fail(worker, { code: 'UPSTREAM_UNKNOWN', message: 'third', status: 503 }, 3_000)

    const notices = alpha.diagnostics()
    expect(notices).toHaveLength(3)
    expect(notices[2]).toMatchObject({
      failureClass: 'transient-upstream',
      recoveryAction: 'stop-and-report',
      attempts: 3,
      budgetExhausted: true,
    })
  })

  it('routes a max-tokens stop to execution-budget and a new worker', () => {
    // Running out of output tokens is an execution-budget failure: the task is
    // not wrong, but the worker cannot carry it, so the move is a fresh worker.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.start(worker)
    h.end(worker, 'max-tokens')

    const [diagnostics] = alpha.diagnostics()
    expect(diagnostics).toMatchObject({
      failureType: 'max-tokens',
      failureClass: 'execution-budget',
      recoveryAction: 'new-worker',
      attempts: 1,
      budgetExhausted: false,
    })
  })

  it('classifies an HTTP 429 as rate-limit and preserves the retry delay', () => {
    // The provider's own retry delay is the reason to wait rather than switch,
    // so it must survive into the notice alongside the rate-limit class.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, {
      code: 'RATE_LIMIT',
      message: 'slow down',
      status: 429,
      providerRetryAfterMs: 3_000,
    }, 1_000)

    const [diagnostics] = alpha.diagnostics()
    expect(diagnostics).toMatchObject({
      failureClass: 'rate-limit',
      recoveryAction: 'retry-same',
      httpStatus: 429,
      retryAfterMs: 3_000,
    })
  })

  it('redacts bearer credentials out of the diagnostic text', () => {
    // A provider error can echo an Authorization header; the notice must never
    // forward the raw bearer token to the Leader.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, {
      code: 'PI_AI_ERROR',
      message: 'provider rejected request with Authorization: Bearer sk-secret123',
    }, 1_000)

    const [diagnostics] = alpha.diagnostics()
    const body = noticeText(alpha.steered.find(message => noticeText(message).includes('Subagent execution needs attention'))!)
    expect(diagnostics.description).toContain('Bearer [redacted]')
    expect(diagnostics.description).not.toContain('sk-secret123')
    expect(body).not.toContain('sk-secret123')
  })

  it('keeps failure counts isolated between two Teams', () => {
    // Budgets are keyed by Team root, so two Teams failing on the same task id
    // must each start their own count at one instead of sharing attempts.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const beta = h.captain('lead-beta', { id: 'team-beta', name: 'Beta Team' })
    const alphaWorker = h.member(alpha, 'member-alpha', 'route-a')
    const betaWorker = h.member(beta, 'member-beta', 'route-a')
    h.board(alpha.agent.id, [ownedTask('shared-task', 'member-alpha')])
    h.board(beta.agent.id, [ownedTask('shared-task', 'member-beta')])

    h.fail(alphaWorker, { code: 'UPSTREAM_UNKNOWN', message: 'alpha 503', status: 503 }, 1_000)
    h.fail(betaWorker, { code: 'UPSTREAM_UNKNOWN', message: 'beta 503', status: 503 }, 1_000)

    const alphaNotice = alpha.diagnostics()
    const betaNotice = beta.diagnostics()
    expect(alphaNotice).toHaveLength(1)
    expect(betaNotice).toHaveLength(1)
    expect(alphaNotice[0]).toMatchObject({ failureClass: 'transient-upstream', attempts: 1, recoveryAction: 'retry-same' })
    expect(betaNotice[0]).toMatchObject({ failureClass: 'transient-upstream', attempts: 1, recoveryAction: 'retry-same' })
  })

  it('does not send a failure notice when the member later completes normally', () => {
    // A transient runtime error that is followed by a clean completion is not a
    // failure the Leader needs to act on, so no notice must be delivered.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    // An error edge arrives first and attaches the run with a live failure.
    h.ctx.emit('agent/error', { agent: worker.agent, error: new Error('a transient hiccup') } as never)
    // The turn then ends normally and the subagent stops as completed.
    h.endCompleted(worker, 1_000)
    h.end(worker, 'completed')

    expect(alpha.diagnostics()).toHaveLength(0)
  })

  it('still emits the ordinary failure notice for a real error stop', () => {
    // The existing keep-alive capability must not regress: a true error stop
    // still produces exactly one watchdog failure notice on the captain.
    const h = createHarness()
    const alpha = h.captain('lead-alpha', { id: 'team-alpha', name: 'Alpha Team' })
    const worker = h.member(alpha, 'member-alpha', 'route-a')
    h.board(alpha.agent.id, [ownedTask('task-alpha', 'member-alpha')])

    h.fail(worker, { code: 'SERVER', message: 'the provider returned 500', status: 500 }, 1_000)

    const notices = alpha.diagnostics()
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      failureType: 'error',
      failureClass: 'transient-upstream',
      recoveryAction: 'retry-same',
      taskId: 'task-alpha',
    })
  })
})
