/**
 * Decide whether a parked Team Leader has nothing left to wait for, and wake it.
 *
 * A Leader waits with `wait_agent`, which settles only when new input reaches
 * its own next step. Every other fact about the team — a member finishing, a
 * member going idle, a subagent ending its lifecycle — is invisible to that
 * wait, so a Leader whose team has already stopped can stay parked until its
 * timeout expires. This module turns those facts into the one thing the wait
 * does observe: a steered next-step message.
 *
 * The judgement is deliberately conservative. "No member is running" is not the
 * same claim as "the work is done", so every decision also reads the Team task
 * board and only reports the cases it can state plainly. When a fact cannot be
 * read the answer is to stay silent and log, because a wrong wake-up costs the
 * Leader a turn and a false claim about the team.
 *
 * Nothing here schedules, retries, or mutates: the notification names what was
 * observed and leaves every decision to the Leader.
 *
 * @module dsh-agent-team-presets/idle-wait-notice
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { TeamTaskView } from '@deepseek-ai/dsh-agent-team'
import type { WaitCall } from './idle-wait.ts'
import type { PresetMemberView } from './team-runtime.ts'

const LOG = 'agent-team-presets'

/** What the notification is asking the Leader to reconsider. */
export type IdleCase = 'collect' | 'redispatch' | 'orphaned' | 'blocked'

/** The facts one judgement rests on, kept so the notice can quote them. */
export interface IdleFinding {
  readonly kind: IdleCase
  readonly members: readonly PresetMemberView[]
  readonly tasks: readonly TeamTaskView[]
  /** Tasks still in progress whose owner is no longer running. */
  readonly orphaned: readonly TeamTaskView[]
  /** Pending tasks whose own dependencies are satisfied, so they can be handed out now. */
  readonly actionable: readonly TeamTaskView[]
  /** Pending tasks still waiting on their `blockedBy` set. */
  readonly blocked: readonly TeamTaskView[]
  /** A stable digest of the facts, used to notify once per distinct state. */
  readonly fingerprint: string
}

/** The live team facts a judgement needs, read fresh on every check. */
export interface IdleWaitSources {
  /** Members of the Team the Leader currently leads. */
  readonly members: (leader: Agent) => readonly PresetMemberView[]
  /** Current tasks, or undefined when the board cannot be read. */
  readonly tasks: (leader: Agent) => readonly TeamTaskView[] | undefined
}

/** Options for the idle wait detector. */
export interface IdleWaitNoticeOptions extends IdleWaitSources {
  readonly enabled: () => boolean
  /** The wait observer that reports parked Leaders. */
  readonly waitOf: (agent: Agent) => WaitCall | undefined
  /** Every Agent currently parked on `wait_agent`. */
  readonly parked: () => readonly Agent[]
  /**
   * Whether this Agent leads the Team the plugin applied.
   *
   * Only a Leader is woken: a member parked on `wait_agent` has its own captain
   * to answer to, and steering it would put two schedulers on one team.
   */
  readonly leads: (agent: Agent) => boolean
}

/** A task is live work when it is neither finished nor deleted. */
function isOpen(task: TeamTaskView): boolean {
  return task.status === 'pending' || task.status === 'in_progress'
}

/**
 * Build a digest of the facts that decide the notification.
 *
 * The digest deliberately carries counts and identities rather than timestamps,
 * so the same team state observed twice produces the same string and the Leader
 * is woken once for it. A member starting, finishing, or a task moving between
 * states all change the digest, which is exactly when a new judgement is due.
 * @param members - the team's members.
 * @param tasks - the current task views.
 * @param orphaned - in-progress tasks whose owner stopped running.
 * @returns a stable string for this state.
 */
function fingerprintOf(
  members: readonly PresetMemberView[],
  tasks: readonly TeamTaskView[],
  finding: Pick<IdleFinding, 'kind' | 'orphaned' | 'actionable' | 'blocked'>,
): string {
  const tally = { running: 0, provisioning: 0, inactive: 0 }
  for (const member of members) tally[member.status] += 1
  // The kind is part of the digest, because moving from "blocked" to
  // "redispatch" is a different message even when the task counts match.
  return [
    finding.kind,
    `m:${tally.running}/${tally.provisioning}/${tally.inactive}`,
    `a:${finding.actionable.map(task => task.id).sort().join(',')}`,
    `b:${finding.blocked.map(task => task.id).sort().join(',')}`,
    `o:${finding.orphaned.map(task => task.id).sort().join(',')}`,
    `d:${tasks.length - finding.actionable.length - finding.blocked.length - finding.orphaned.length}`,
  ].join('|')
}

/**
 * Judge one parked Leader's team.
 *
 * Returns undefined whenever the honest answer is "do not intervene": work is
 * still moving, the board cannot be read, or the state does not match any case
 * this detector can state without guessing.
 * @param sources - the live readers for members and tasks.
 * @param leader - the parked Leader.
 * @returns the finding, or undefined when no wake-up is justified.
 */
export function judge(sources: IdleWaitSources, leader: Agent): IdleFinding | undefined {
  const members = sources.members(leader)
  const tasks = sources.tasks(leader)
  // An unreadable board is not an empty board. Reporting "everything is done"
  // on a failed read would be the one mistake this detector must never make.
  if (tasks === undefined) return undefined
  // Provisioning means a member is being created right now, and running means
  // work is in flight. Either way the Leader still has something to wait for.
  if (members.some(member => member.status === 'running' || member.status === 'provisioning')) return undefined
  const live = new Set(members.filter(member => member.status === 'running').map(member => member.id))
  // A task that moved past pending no longer waits on its blockers, so only the
  // pending ones are split by readiness, and in-progress ones are grouped by
  // whether their executor is still there.
  const inProgress = tasks.filter(task => task.status === 'in_progress')
  const pending = tasks.filter(task => task.status === 'pending')
  // `ready` is the Host's own answer to "may this be started now": it is true
  // only for a pending task whose whole `blockedBy` set completed. Reusing it is
  // the difference between "nobody is working" and "nothing can be worked".
  const actionable = pending.filter(task => task.ready)
  const blocked = pending.filter(task => !task.ready)
  // An in-progress task whose owner is no longer a live member has lost its
  // executor. An unrecorded owner is equally unattributable.
  const orphaned = inProgress.filter(task => task.ownerId === undefined || !live.has(task.ownerId))
  const groups = { orphaned, actionable, blocked }
  const fingerprint = (kind: IdleCase): string => fingerprintOf(members, tasks, { kind, ...groups })
  // Lost executors are the most urgent thing a Leader can act on, so they win
  // over every assignment question.
  if (orphaned.length > 0) return { kind: 'orphaned', members, tasks, ...groups, fingerprint: fingerprint('orphaned') }
  if (actionable.length > 0) return { kind: 'redispatch', members, tasks, ...groups, fingerprint: fingerprint('redispatch') }
  // Work is pending but every task still waits on a blocker. Telling the Leader
  // to hand it out would be wrong: nothing can start until the dependency is
  // resolved, so the notice points at the dependency instead.
  if (blocked.length > 0) return { kind: 'blocked', members, tasks, ...groups, fingerprint: fingerprint('blocked') }
  // Nothing is running, nothing is open. This is the one case where the team is
  // genuinely finished, and the Leader owes the user a summary.
  return { kind: 'collect', members, tasks, ...groups, fingerprint: fingerprint('collect') }
}

/** One-line summary the client shows for this notice. */
const SUMMARIES: Record<IdleCase, string> = {
  collect: 'Team has no work left; results are ready to summarize',
  redispatch: 'Team has open tasks but nobody running them',
  orphaned: 'Team has tasks whose executor stopped',
  blocked: 'Team tasks are waiting on unfinished dependencies',
}

/**
 * Compose the wake-up message.
 *
 * The text states what was observed and what the Leader may want to do, in that
 * order, and ends by naming its own limits. A Leader that treats this as an
 * instruction would hand its scheduling authority to a monitor, which is the
 * one thing this detector must not take.
 * @param finding - the judged state.
 * @param teamName - the Team's display name, when known.
 * @returns the message to steer.
 */
export function composeNotice(finding: IdleFinding, teamName: string | undefined): string {
  const active = finding.members.filter(member => member.status !== 'inactive')
  const idle = finding.members.length - active.length
  const memberLines = finding.members.length === 0
    ? ['- No member is recorded for this Team.']
    : [
        `- ${finding.members.length} member(s): ${idle} idle, ${active.length} still active.`,
        ...finding.members.slice(0, 8).map(member => `  - ${member.name}: ${member.status}`),
      ]
  const open = finding.tasks.filter(isOpen)
  const done = finding.tasks.length - open.length
  const taskLines = finding.tasks.length === 0
    ? ['- The task board is empty.']
    : [
        `- ${finding.tasks.length} task(s): ${done} completed, ${finding.actionable.length} ready to start, ${finding.blocked.length} blocked, ${finding.orphaned.length} in progress with no executor.`,
        ...finding.orphaned.slice(0, 5).map(task => `  - #${task.id} "${task.subject}" lost its executor (owner ${task.ownerName ?? task.ownerId ?? 'unrecorded'}).`),
        ...finding.blocked.slice(0, 5).map(task => `  - #${task.id} "${task.subject}" is waiting on ${task.blockedBy.join(', ') || 'an unfinished task'}.`),
      ]
  const guidance: Record<IdleCase, string[]> = {
    collect: [
      'No member is running and no task is open, so this team has nothing left to execute.',
      'Summarize the results for the user, or report what remains unresolved before ending the team task.',
    ],
    redispatch: [
      'No member is running, but the task board still holds open work.',
      'Re-read the board, then either assign the open tasks to members, resume an existing one, or finish them yourself.',
    ],
    orphaned: [
      'A task is still marked in progress while the member that held it is no longer running.',
      'Check whether that work actually finished. Reassign it, resume the original agent, or close the task with what you know.',
    ],
    blocked: [
      'Every open task is still waiting on its dependencies, so there is nothing that can start right now.',
      'Check the blockedBy chain. Finish, reopen, or drop the blocking task before asking anyone to take the dependent work.',
    ],
  }
  return [
    '[Team Watchdog]',
    '',
    'No effective execution activity is left in this team while you are waiting.',
    '',
    ...(teamName === undefined ? [] : [`Team: ${teamName}`, '']),
    'Members:',
    ...memberLines,
    '',
    'Tasks:',
    ...taskLines,
    '',
    ...guidance[finding.kind],
    '',
    'This notice only reports what was observed. It does not change tasks or members, and it does not decide the outcome for you.',
  ].join('\n')
}

/**
 * Wake parked Leaders whose team has stopped making progress.
 *
 * Each Leader is judged at most once per distinct team state. The record is
 * cleared the moment that Leader's wait ends, so a later wait — after new work
 * started, or after the Leader acted on the notice — is judged again from
 * scratch instead of inheriting a stale decision.
 * @param ctx - the plugin context carrying the logger.
 * @param options - the live readers, the wait observer, and the enable switch.
 * @returns the check entry point and a disposer.
 */
export function registerIdleWaitNotice(ctx: Context, options: IdleWaitNoticeOptions): {
  /** Re-judge one Agent. Safe to call for every state change. */
  check(agent: Agent): void
  /** Re-judge every currently parked Leader. */
  checkAll(): void
  /** Drop one Agent's record, for teardown and Agent disposal. */
  forget(agent: Agent): void
  dispose(): void
} {
  // Keyed by Agent instance, so two Sessions running the same Team never share a
  // verdict, and a replaced Agent never inherits the old one's suppression.
  const notified = new Map<Agent, string>()
  let disposed = false

  function check(agent: Agent): void {
    if (disposed || !options.enabled()) return
    const call = options.waitOf(agent)
    if (call === undefined) {
      // The wait is over. Whatever happens next is a new judgement, so the
      // suppression has to go with it.
      notified.delete(agent)
      return
    }
    if (!options.leads(agent)) return
    // Input already waiting means the Leader is about to run anyway. Steering
    // now would add a second message to the batch it is already going to read.
    if (agent.inbox.nextStep.length > 0 || agent.inbox.nextTurn.length > 0) return
    let finding: IdleFinding | undefined
    try {
      finding = judge(options, agent)
    } catch (error: unknown) {
      // A failed read is not evidence about the team. Stay silent and keep the
      // reason, because a wrong wake-up is worse than a missed one.
      ctx.logger.warn(`${LOG}: could not judge idle wait for %s: %s`, agent.id, String(error))
      return
    }
    if (finding === undefined) return
    if (notified.get(agent) === finding.fingerprint) return
    try {
      agent.steer(createUserMessage({
        content: [{ type: 'text', text: composeNotice(finding, undefined) }],
        source: {
          kind: 'team-watchdog',
          form: 'notice',
          summary: boundContextSummary(SUMMARIES[finding.kind]),
        },
      }))
    } catch (error: unknown) {
      ctx.logger.warn(`${LOG}: could not deliver idle wait notice for %s: %s`, agent.id, String(error))
      return
    }
    // Recorded only after the steer succeeded, so a failed delivery can be
    // retried by the next state change instead of being suppressed forever.
    notified.set(agent, finding.fingerprint)
  }

  return {
    check,
    checkAll() {
      // Every parked Leader has to be re-judged, not only the ones already
      // notified: a state change can make a previously quiet team actionable.
      for (const agent of options.parked()) check(agent)
    },
    forget(agent: Agent) {
      notified.delete(agent)
    },
    dispose() {
      disposed = true
      notified.clear()
    },
  }
}
