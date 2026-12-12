/** Observe the Host's subagent tree and report unfinished work to the applied Team captain. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { boundContextSummary, createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId, TurnEndReason } from '@deepseek-ai/dsh-session'
import type { SubagentResult, SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import type { TeamPreset } from './types.ts'
import { classifyFailure, factsOfError } from './failure-classify.ts'
import type { FailureClass, FailureVerdict, RecoveryAction } from './failure-classify.ts'
import { FailureLedger } from './failure-ledger.ts'
import type { RecoveryRecord } from './failure-ledger.ts'
import { registerWaitObserver } from './idle-wait.ts'
import { registerIdleWaitNotice } from './idle-wait-notice.ts'
import type { IdleWaitSources } from './idle-wait-notice.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'team-watchdog': { kind: 'team-watchdog'; form: 'notice'; summary: string }
  }
}

interface WatchdogOptions extends IdleWaitSources {
  readonly enabled: () => boolean
  readonly teamOf: (captain: Agent) => Pick<TeamPreset, 'id' | 'name'> | undefined
}

interface Failure {
  readonly code: string
  readonly message: string
  readonly time: number
  /** HTTP status the provider returned, when the failure carried one. */
  readonly httpStatus?: number
  /** Provider-requested retry delay, when it stated one. */
  readonly retryAfterMs?: number
}

/** The classification and budget state attached to one failure notice. */
interface Recovery {
  readonly verdict: FailureVerdict
  readonly record: RecoveryRecord
}

type StopReason = SubagentResult['stopReason']
type FailureKind = 'error' | 'max-tokens' | 'refusal'

interface Run {
  readonly id: SessionId
  readonly runId: SubagentRunInfo['runId'] | undefined
  readonly captain: Agent
  readonly team: Pick<TeamPreset, 'id' | 'name'>
  readonly parentId: SessionId
  readonly parentName: string
  localAgent: Agent | undefined
  name: string
  liveFailure?: Failure | undefined
  turnEnd?: { reason: TurnEndReason['kind']; failure?: Failure; time: number } | undefined
  native?: { id: MessageId; reason: StopReason } | undefined
  reportedWhileParked?: boolean | undefined
}

const RECOVERY_GUIDANCE = 'Check the failed agent’s assigned work and current task status. You may resume the same '
  + 'session with send_message, use spawn_team_member to summon a replacement, reassign unfinished work, or finish it '
  + 'yourself. Check which tools are available to you. Report any unresolved blocker to the user before ending the team task.'

function isFailure(reason: StopReason): reason is FailureKind {
  return reason === 'error' || reason === 'max-tokens' || reason === 'refusal'
}

function boundedDiagnostic(text: string): string {
  const line = text.replace(/\bhttps?:\/\/[^\s<>"']+/gi, url => {
    try {
      const parsed = new URL(url)
      return parsed.origin + parsed.pathname
    } catch {
      return '[URL omitted]'
    }
  }).replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]').replace(/\s+/g, ' ').trim()
  return line.length > 480 ? `${line.slice(0, 479)}…` : line
}

function liveFailure(error: unknown): Failure {
  const facts = factsOfError(error)
  return {
    code: facts.code ?? 'UNKNOWN',
    message: facts.message ?? 'Unknown runtime error.',
    time: Date.now(),
    ...facts.httpStatus === undefined ? {} : { httpStatus: facts.httpStatus },
    ...facts.retryAfterMs === undefined ? {} : { retryAfterMs: facts.retryAfterMs },
  }
}

/** Class-specific guidance appended to a failure notice. */
const CLASS_GUIDANCE: Record<FailureClass, string> = {
  'resource-exhaustion': 'The account or its quota cannot serve this request. Check whether you have an independent route or '
    + 'account; if you and this member share the same exhausted account, do not retry on it — report the block instead.',
  'rate-limit': 'The provider asked us to slow down. Honor any stated retry delay, then retry a bounded number of times; '
    + 'if the same route stays limited, move the work to a different route rather than abandoning it.',
  'transient-upstream': 'This is the provider or transport, not the work. Keep the task delegated: retry a bounded number of '
    + 'times, then switch to a different provider or model route. Do not take the task over because of one or two upstream errors.',
  'execution-budget': 'The execution context cannot carry the task further. Spawn a new worker with the handoff package and '
    + 'keep the same TASK_ID; do not ask the same agent to continue and do not absorb its code work yourself.',
  configuration: 'A credential, model, or permission is wrong. Retrying changes nothing. Report the exact cause and stop '
    + 'until it is corrected.',
  unknown: 'The cause is not machine-readable. Keep the diagnostics, do not assume it is a quota problem, and decide with '
    + 'your own evidence before retrying or taking over.',
}

/** The recovery move stated in words, so the Leader does not have to map a token. */
const ACTION_TEXT: Record<RecoveryAction, string> = {
  'retry-same': 'retry the same worker and route (bounded)',
  'switch-route': 'retry on a different provider or model route',
  'leader-takeover': 'you may take this task over only if you have an independent usable route',
  'new-worker': 'spawn a new worker with the full handoff package, keeping the same TASK_ID',
  'stop-and-report': 'stop retrying and report the cause',
  inspect: 'keep the diagnostics and decide with your own evidence',
}

function describeFailure(run: Run, kind: FailureKind, recovery: Recovery | undefined): string {
  const captured = kind === 'error' ? run.turnEnd?.failure ?? run.liveFailure : undefined
  const fallback = kind === 'max-tokens'
    ? { code: 'MAX_TOKENS', message: 'The agent reached its output-token limit.' }
    : kind === 'refusal'
      ? { code: 'RUN_REFUSED', message: 'The runtime declined the agent’s work.' }
      : { code: 'SUBAGENT_ERROR', message: 'The subagent runtime reported an error without a structured cause.' }
  const { code, message } = captured ?? fallback
  const verdict = recovery?.verdict
  const record = recovery?.record
  const diagnostics = {
    team: run.team.name, teamId: run.team.id, captainSessionId: run.captain.id,
    taskId: record?.taskId, agent: run.name, sessionId: run.id, parent: run.parentName, parentSessionId: run.parentId,
    relationship: run.captain.id === run.parentId ? 'direct' : 'descendant',
    failureType: kind,
    failureClass: verdict?.class ?? 'unknown',
    recoveryAction: record?.action ?? 'inspect',
    attempts: record?.attempts,
    budgetExhausted: record?.exhausted ?? false,
    ...(captured?.httpStatus === undefined ? {} : { httpStatus: captured.httpStatus }),
    ...(captured?.retryAfterMs === undefined ? {} : { retryAfterMs: captured.retryAfterMs }),
    code: boundedDiagnostic(code), description: boundedDiagnostic(message),
    time: new Date(captured?.time ?? run.turnEnd?.time ?? Date.now()).toISOString(),
  }
  const guidance = verdict === undefined
    ? RECOVERY_GUIDANCE
    : `[${verdict.class}] ${CLASS_GUIDANCE[verdict.class]}\nRecovery: ${ACTION_TEXT[record?.action ?? 'inspect']}.`
      + (record?.exhausted === true
        ? '\nThe recovery budget for this task and failure class is spent; treat the task as blocked and report it.'
        : '')
  return '[Team Watchdog] Subagent execution needs attention. Diagnostic data:\n'
    + JSON.stringify(diagnostics) + `\n${guidance}`
}

/** Register one observer set for the plugin lifetime. Runs are tracked independently of the switch. */
export function registerTeamWatchdog(ctx: Context, options: WatchdogOptions) {
  const runs = new Map<SessionId, Run>()
  const releasedResidencies = new WeakSet<Agent>()
  // A native notice is paired to this run by the runtime's synchronous insertion/end order.
  // The waterfall preserves its identity and source and commits the enrichment in user/message.
  type Enrichment = { teamId: string; text: string | null }
  const enrichments = new Map<Agent, Map<MessageId, Enrichment>>()
  // Recovery budgets live for the plugin lifetime, keyed by Team root and task,
  // so a member replacement never resets what the task has already spent.
  const ledger = new FailureLedger()
  let disposed = false

  /** The model route a member ran on, as `provider/model` when readable. */
  function routeOf(run: Run): string | undefined {
    try {
      const selection = run.localAgent?.model.current()
      if (selection === undefined) return undefined
      return `${selection.provider}/${selection.model}`
    } catch {
      return undefined
    }
  }

  /** The in-progress task a member owns, when the board names one. */
  function taskOf(run: Run): string | undefined {
    try {
      const tasks = options.tasks(run.captain)
      if (tasks === undefined) return undefined
      return tasks.find(task => task.status === 'in_progress' && task.ownerId === run.id)?.id
    } catch {
      return undefined
    }
  }

  /**
   * Classify one failure and charge it to the owning task's recovery budget.
   *
   * A member with no recorded task still gets classified: its own Session id is
   * the task stand-in, so the notice is useful even when the Leader never put the
   * work on the board.
   * @param run - the failed member.
   * @param kind - the failure shape the Host reported.
   * @returns the verdict and budget state, or undefined when nothing was captured.
   */
  function recoveryOf(run: Run, kind: FailureKind): Recovery | undefined {
    const captured = kind === 'error' ? run.turnEnd?.failure ?? run.liveFailure : undefined
    if (captured === undefined && kind === 'error') return undefined
    const facts = {
      ...(captured === undefined ? {} : {
        code: captured.code,
        message: captured.message,
        ...captured.httpStatus === undefined ? {} : { httpStatus: captured.httpStatus },
        ...captured.retryAfterMs === undefined ? {} : { retryAfterMs: captured.retryAfterMs },
      }),
      stopReason: kind,
    }
    const verdict = classifyFailure(facts)
    const route = routeOf(run)
    const taskId = taskOf(run) ?? String(run.id)
    const decision = ledger.record(run.captain.id, {
      taskId,
      class: verdict.class,
      ...route === undefined ? {} : { route },
      owner: String(run.id),
      // The failure time is stable for one captured failure, so a Host re-emit of
      // the same error does not consume a second attempt.
      signature: `${run.id}:${captured?.time ?? run.turnEnd?.time ?? 0}:${captured?.code ?? kind}`,
    })
    return { verdict, record: decision.record }
  }

  // Idle-wait detection rides on the same activation as the failure watch: both
  // answer "is this team still able to make progress", and both report through
  // the captain's own next step. Keeping them in one registration is what lets
  // teardown release them together.
  const idleNotice = registerIdleWaitNotice(ctx, {
    enabled: options.enabled,
    waitOf: agent => waits.waitOf(agent),
    parked: () => waits.waiting.map(call => call.agent),
    members: options.members,
    tasks: options.tasks,
    leads: agent => options.teamOf(agent) !== undefined,
  })
  const waits = registerWaitObserver(ctx, {
    // A wait edge, a member edge, and an inbox edge all mean the same thing
    // here: this Leader's team state may have changed since it parked.
    onChange: (_call, agent) => { idleNotice.check(agent) },
  })

  function current(run: Run): boolean {
    return !disposed && ctx.agents.get(run.captain.id) === run.captain && options.teamOf(run.captain)?.id === run.team.id
  }

  function attach(info: Pick<SubagentRunInfo, 'id' | 'parentSessionId'>, runId: Run['runId'], local?: Agent): Run | undefined {
    const parent = ctx.agents.get(info.parentSessionId)
    const member = local ?? parent
    if (disposed || member === undefined) return undefined
    try {
      const captain = ctx.subagents.rootOf(member)
      const team = options.teamOf(captain)
      if (team === undefined || info.id === captain.id) return undefined
      const names = ctx.subagents.namesOf(member)
      const run: Run = {
        id: info.id, runId, captain, team, parentId: info.parentSessionId,
        parentName: local === undefined ? names.self : names.parent ?? info.parentSessionId,
        name: local === undefined ? info.id : names.self, localAgent: local,
      }
      runs.set(info.id, run)
      return run
    } catch (error: unknown) {
      // The Host does not publish tree ownership before a child is admitted.
      if (!(error instanceof HarnessError) || error.code !== 'UNAUTHORIZED') {
        ctx.logger.warn('agent-team-presets: could not resolve subagent ownership for %s: %s', info.id, String(error))
      }
      return undefined
    }
  }

  function runOf(agent: Agent): Run | undefined {
    const existing = runs.get(agent.id)
    if (existing !== undefined) return existing.localAgent === agent ? existing : undefined
    // A scope may mount while a child is already resident. Establish its identity
    // through the live runtime, never by treating ordinary Session forks as children.
    const parentSessionId = agent.session.header.parentSession
    if (agent.session.header.origin !== 'subagent' || parentSessionId === undefined || releasedResidencies.has(agent)) return undefined
    return attach({ id: agent.id, parentSessionId }, undefined, agent)
  }

  function note(run: Run, kind: FailureKind): boolean {
    try {
      const text = describeFailure(run, kind, recoveryOf(run, kind))
      run.captain.steer(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'team-watchdog', form: 'notice', summary: boundContextSummary(`Subagent ${run.name} needs attention`) },
      }))
      return true
    } catch (error: unknown) {
      ctx.logger.warn('agent-team-presets: could not deliver watchdog notice for %s: %s', run.id, String(error))
      return false
    }
  }

  function release(captain: Agent): void {
    enrichments.delete(captain)
    idleNotice.forget(captain)
    ledger.forget(String(captain.id))
    for (const [id, run] of runs) {
      if (run.captain !== captain) continue
      // A parked old child can survive a Team change. Do not adopt its later
      // errors into the replacement Team while that same residency is alive.
      if (run.localAgent !== undefined) releasedResidencies.add(run.localAgent)
      runs.delete(id)
    }
  }

  ctx.on('subagent/start', info => {
    attach(info, info.runId, info.local ? ctx.agents.get(info.id) : undefined)
  })
  ctx.on('agent/error', ({ agent, error }) => {
    if (!options.enabled()) return
    const run = runOf(agent)
    if (run !== undefined && current(run)) {
      run.turnEnd = undefined
      run.liveFailure = liveFailure(error)
    }
  })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'subagent/catalog') {
      const run = runs.get(event.data.childId)
      if (run?.parentId !== session.id || run.localAgent !== undefined || !('name' in event.data)) return
      run.name = run.parentName === 'lead' ? event.data.name : `${run.parentName}/${event.data.name}`
      return
    }
    if (event.type !== 'turn/start' && event.type !== 'turn/end') return
    if (!options.enabled() || !session.isOwnSeq(event.seq)) return
    const agent = ctx.agents.get(session.id)
    if (agent?.session !== session) return
    const run = event.type === 'turn/end' && event.data.reason.kind === 'error' ? runOf(agent) : runs.get(agent.id)
    if (run?.localAgent !== agent || !current(run)) return
    if (event.type === 'turn/start') {
      run.liveFailure = undefined
      run.turnEnd = undefined
      run.reportedWhileParked = undefined
      return
    }
    const { reason } = event.data
    if (reason.kind === 'error') {
      const { code, message, status, providerRetryAfterMs } = reason.error
      // An UNKNOWN code with a live capture prefers the captured facts, which
      // carry the resolved status and retry delay the flattened reason lacks.
      const diagnostic = code === 'UNKNOWN' && run.liveFailure !== undefined
        ? run.liveFailure
        : {
            code, message,
            ...status === undefined ? {} : { httpStatus: status },
            ...providerRetryAfterMs === undefined ? {} : { retryAfterMs: providerRetryAfterMs },
          }
      run.turnEnd = { reason: reason.kind, failure: { ...diagnostic, time: event.time }, time: event.time }
    } else {
      run.turnEnd = { reason: reason.kind, time: event.time }
    }
    run.liveFailure = undefined
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle') return
    const pending = enrichments.get(agent)
    if (pending !== undefined) {
      // A pre-step can fail before the waterfall, after claiming its input.
      const waiting = new Set([...agent.inbox.nextStep, ...agent.inbox.nextTurn].map(message => message.id))
      for (const id of pending.keys()) if (!waiting.has(id)) pending.delete(id)
      if (pending.size === 0) enrichments.delete(agent)
    }
    if (!options.enabled()) return
    const run = runs.get(agent.id)
    // After a committed failure the Host can leave accepted inbox work parked
    // on an idle child. Its settlement watcher then has no end edge to publish.
    if (run?.localAgent === agent && run.turnEnd?.reason === 'error'
      && !run.reportedWhileParked && current(run)
      && (agent.inbox.nextStep.length > 0 || agent.inbox.nextTurn.length > 0)) {
      run.reportedWhileParked = note(run, 'error')
    }
  })
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    const source = message.source
    if (source.kind !== 'subagent-settled' || source.stopReason === undefined) return
    const run = runs.get(source.senderSessionId)
    if (run?.parentId === agent.id && current(run)) run.native = { id: message.id, reason: source.stopReason }
  })
  ctx.on('subagent/end', info => {
    const run = runs.get(info.id)
    if (run === undefined || (run.runId !== undefined && run.runId !== info.runId)) return
    runs.delete(info.id)
    if (!options.enabled() || !current(run)) return
    // Host teardown can fail after successful or cancelled work. The parent's
    // native notice describes the actual work result before teardown is folded in.
    const kind = run.native?.reason ?? info.stopReason
    if (!isFailure(kind) || run.turnEnd?.reason === 'aborted') return
    if (run.native !== undefined && run.parentId === run.captain.id) {
      let pending = enrichments.get(run.captain)
      if (pending === undefined) { pending = new Map(); enrichments.set(run.captain, pending) }
      pending.set(run.native.id, {
        teamId: run.team.id,
        text: run.reportedWhileParked ? null : describeFailure(run, kind, recoveryOf(run, kind)),
      })
    } else if (!run.reportedWhileParked) {
      note(run, kind)
    }
  })
  ctx.on('agent/disposed', ({ agent }) => { idleNotice.forget(agent) })
  ctx.on('agent/inbox/discarded', ({ agent, message }) => {
    const pending = enrichments.get(agent)
    if (pending?.delete(message.id) && pending.size === 0) enrichments.delete(agent)
  })
  ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
    const pending = enrichments.get(agent)
    if (pending === undefined || !messages.some(message => pending.has(message.id))) return next()
    try {
      const decision = await next()
      const teamId = options.teamOf(agent)?.id
      if (decision.kind !== 'enter' || disposed || !options.enabled() || enrichments.get(agent) !== pending) return decision
      const withDiagnostics = (message: UserMessage): UserMessage[] => {
        const item = pending.get(message.id)
        if (item === undefined || teamId !== item.teamId) return [message]
        if (item.text === null) return []
        return [{ ...message, content: [...message.content, { type: 'text', text: item.text }] }]
      }
      return { ...decision, messages: decision.messages.flatMap(withDiagnostics) }
    } finally {
      for (const message of messages) pending.delete(message.id)
      if (pending.size === 0 && enrichments.get(agent) === pending) enrichments.delete(agent)
    }
  })

  return {
    release,
    settingsChanged() {
      if (options.enabled()) return
      enrichments.clear()
      for (const run of runs.values()) {
        run.liveFailure = undefined
        run.turnEnd = undefined
      }
    },
    dispose() {
      disposed = true
      runs.clear()
      enrichments.clear()
      ledger.clear()
      // The observer goes first: it owns the `tools/execute` wrapper, and the
      // notice reads `waitOf` through it.
      waits.dispose()
      idleNotice.dispose()
    },
  }
}
