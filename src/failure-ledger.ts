/**
 * Per-task, per-class recovery accounting for failed Team members.
 *
 * The point of this ledger is a specific failure of judgement: a Leader that
 * gives up after the second error and does the work itself. That reflex is only
 * ever right when the errors are of a kind a retry cannot fix. So the ledger
 * gives each logical task its own budget inside each failure class, and reports
 * back whether another attempt is allowed, whether the route should change, and
 * whether the task has run out of recoveries and must be reported as blocked.
 *
 * Counts are per task, never global, and every record is keyed by the Team root
 * Session, so two Teams failing at once never share a budget. Records survive a
 * worker replacement: the same task on a new worker continues the same count,
 * because what is running out of attempts is the task, not the agent.
 *
 * @module dsh-agent-team-presets/failure-ledger
 */

import type { FailureClass, RecoveryAction } from './failure-classify.ts'

/**
 * How many failures of one class a task may report before it is called blocked.
 *
 * The first failure is not a retry: it is the event that decides the first move.
 * So a class whose first move is itself an attempt at recovery — a route switch,
 * a replacement worker, a Leader takeover — still allows that one attempt before
 * the budget is spent. A class whose first move is already "stop" reaches the
 * limit on that first failure, which is what makes the two behave differently
 * even though both consult the same counter.
 */
const MAX_ATTEMPTS: Record<FailureClass, number> = {
  // retry once, then switch route once, then stop.
  'transient-upstream': 3,
  // several spaced attempts are reasonable for a limit that may lift.
  'rate-limit': 4,
  // the first failure asks the Leader to try an independent route; a failure on
  // that too means the account really is out and the task is blocked.
  'resource-exhaustion': 2,
  // a wrong key or missing permission is not a retry problem at all.
  configuration: 1,
  // one replacement worker is the budget case's whole point; a second failure
  // means the task needs a human, not a third worker.
  'execution-budget': 2,
  // inspect the first time, stop and report if it happens again.
  unknown: 2,
}

/** The state the ledger keeps for one (task, class) pair under one Team root. */
export interface RecoveryRecord {
  readonly taskId: string
  readonly class: FailureClass
  /** Recovery attempts consumed so far. */
  readonly attempts: number
  /** The recovery move the ledger advises for the next attempt. */
  readonly action: RecoveryAction
  /** Whether the budget for this class is spent. */
  readonly exhausted: boolean
  /** Routes this task has already failed on, in first-failure order. */
  readonly routes: readonly string[]
  /** The member that reported the latest failure. */
  readonly owner?: string
  readonly updatedAt: number
}

/** What one failure event tells the ledger. */
export interface FailureEvent {
  /** The logical task the worker was doing, when the Leader recorded one. */
  readonly taskId: string
  readonly class: FailureClass
  /** The model route that failed, as `provider/model` when known. */
  readonly route?: string
  /** The member that failed. */
  readonly owner?: string
  /**
   * A stable identity for this one failure, so an event replayed by the Host (a
   * retried request, a re-emitted error) is not counted twice.
   */
  readonly signature?: string
}

/** The ledger's answer for one failure event. */
export interface LedgerDecision {
  readonly record: RecoveryRecord
  /** Whether this event was a replay the ledger already counted. */
  readonly duplicate: boolean
}

/** Key one Team root's task-class budget so Teams never share it. */
function keyOf(rootSessionId: string, taskId: string, failureClass: FailureClass): string {
  return `${rootSessionId}\u0000${taskId}\u0000${failureClass}`
}

/**
 * Track recovery budgets per task and class.
 *
 * The ledger is intentionally small and synchronous: it holds counters and route
 * names, never error bodies, so it cannot leak a credential and cannot grow with
 * the size of a failure message.
 */
export class FailureLedger {
  private readonly records = new Map<string, RecoveryRecord>()
  private readonly signatures = new Set<string>()

  /**
   * Record one failure and return the resulting budget state.
   *
   * The advised action is the class default, narrowed by how much budget is
   * left: a transient failure switches route once the same route has already
   * failed, and a spent budget downgrades every class to stop-and-report so the
   * Leader is told to stop rather than retry into a wall.
   * @param rootSessionId - the Team Lead Session that owns the task.
   * @param event - the failure facts to account for.
   * @returns the updated record and whether this event was a replayed duplicate.
   */
  record(rootSessionId: string, event: FailureEvent): LedgerDecision {
    const signature = event.signature === undefined ? undefined : `${rootSessionId}\u0000${event.signature}`
    if (signature !== undefined && this.signatures.has(signature)) {
      const existing = this.records.get(keyOf(rootSessionId, event.taskId, event.class))
      // A replay means the Host re-emitted an error already counted; report the
      // current state unchanged so the caller does not notify a second time.
      return { record: existing ?? this.blank(event), duplicate: true }
    }
    if (signature !== undefined) this.signatures.add(signature)

    const key = keyOf(rootSessionId, event.taskId, event.class)
    const previous = this.records.get(key)
    const attempts = (previous?.attempts ?? 0) + 1
    const routes = event.route === undefined || previous?.routes.includes(event.route) === true
      ? previous?.routes ?? []
      : [...(previous?.routes ?? []), event.route]
    const limit = MAX_ATTEMPTS[event.class]
    const exhausted = attempts >= limit
    const action = this.actionFor(event.class, attempts, exhausted, routes.length)
    const record: RecoveryRecord = {
      taskId: event.taskId,
      class: event.class,
      attempts,
      action,
      exhausted,
      routes,
      ...event.owner === undefined ? {} : { owner: event.owner },
      updatedAt: Date.now(),
    }
    this.records.set(key, record)
    return { record, duplicate: false }
  }

  /** A blank record for a duplicate that has no prior state to read. */
  private blank(event: FailureEvent): RecoveryRecord {
    return {
      taskId: event.taskId,
      class: event.class,
      attempts: 0,
      action: 'inspect',
      exhausted: false,
      routes: event.route === undefined ? [] : [event.route],
      updatedAt: Date.now(),
    }
  }

  /**
   * Choose the recovery move for one attempt.
   * @param failureClass - the classified family.
   * @param attempts - attempts consumed, including this one.
   * @param exhausted - whether the budget is now spent.
   * @param routeCount - how many distinct routes have failed for this task.
   * @returns the advised recovery action.
   */
  private actionFor(
    failureClass: FailureClass,
    attempts: number,
    exhausted: boolean,
    routeCount: number,
  ): RecoveryAction {
    if (exhausted) return 'stop-and-report'
    switch (failureClass) {
      case 'transient-upstream':
        // The first wobble is a retry; once the same route has failed again the
        // honest next move is a different route, not a third identical attempt.
        return routeCount >= 2 ? 'switch-route' : 'retry-same'
      case 'rate-limit':
        return attempts >= 2 && routeCount >= 2 ? 'switch-route' : 'retry-same'
      case 'resource-exhaustion':
        return 'leader-takeover'
      case 'execution-budget':
        return 'new-worker'
      case 'configuration':
        return 'stop-and-report'
      default:
        return 'inspect'
    }
  }

  /** Read one task's record for a class, if it has any. */
  read(rootSessionId: string, taskId: string, failureClass: FailureClass): RecoveryRecord | undefined {
    return this.records.get(keyOf(rootSessionId, taskId, failureClass))
  }

  /** Every record one Team root holds, for diagnostics and teardown. */
  of(rootSessionId: string): RecoveryRecord[] {
    const prefix = `${rootSessionId}\u0000`
    return [...this.records.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, record]) => record)
  }

  /**
   * Drop one Team's records when its Agent is gone.
   *
   * Called on Team release and Agent disposal against the Agent instance, so a
   * replacement Team on the same Session id does not inherit spent budgets.
   * @param rootSessionId - the Team Lead Session whose records are released.
   */
  forget(rootSessionId: string): void {
    const prefix = `${rootSessionId}\u0000`
    for (const key of [...this.records.keys()]) if (key.startsWith(prefix)) this.records.delete(key)
    for (const signature of [...this.signatures]) if (signature.startsWith(prefix)) this.signatures.delete(signature)
  }

  /** Drop everything, for plugin teardown. */
  clear(): void {
    this.records.clear()
    this.signatures.clear()
  }
}
