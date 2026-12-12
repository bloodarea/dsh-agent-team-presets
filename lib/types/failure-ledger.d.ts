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
import type { FailureClass, RecoveryAction } from './failure-classify.ts';
/** The state the ledger keeps for one (task, class) pair under one Team root. */
export interface RecoveryRecord {
    readonly taskId: string;
    readonly class: FailureClass;
    /** Recovery attempts consumed so far. */
    readonly attempts: number;
    /** The recovery move the ledger advises for the next attempt. */
    readonly action: RecoveryAction;
    /** Whether the budget for this class is spent. */
    readonly exhausted: boolean;
    /** Routes this task has already failed on, in first-failure order. */
    readonly routes: readonly string[];
    /** The member that reported the latest failure. */
    readonly owner?: string;
    readonly updatedAt: number;
}
/** What one failure event tells the ledger. */
export interface FailureEvent {
    /** The logical task the worker was doing, when the Leader recorded one. */
    readonly taskId: string;
    readonly class: FailureClass;
    /** The model route that failed, as `provider/model` when known. */
    readonly route?: string;
    /** The member that failed. */
    readonly owner?: string;
    /**
     * A stable identity for this one failure, so an event replayed by the Host (a
     * retried request, a re-emitted error) is not counted twice.
     */
    readonly signature?: string;
}
/** The ledger's answer for one failure event. */
export interface LedgerDecision {
    readonly record: RecoveryRecord;
    /** Whether this event was a replay the ledger already counted. */
    readonly duplicate: boolean;
}
/**
 * Track recovery budgets per task and class.
 *
 * The ledger is intentionally small and synchronous: it holds counters and route
 * names, never error bodies, so it cannot leak a credential and cannot grow with
 * the size of a failure message.
 */
export declare class FailureLedger {
    private readonly records;
    private readonly signatures;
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
    record(rootSessionId: string, event: FailureEvent): LedgerDecision;
    /** A blank record for a duplicate that has no prior state to read. */
    private blank;
    /**
     * Choose the recovery move for one attempt.
     * @param failureClass - the classified family.
     * @param attempts - attempts consumed, including this one.
     * @param exhausted - whether the budget is now spent.
     * @param routeCount - how many distinct routes have failed for this task.
     * @returns the advised recovery action.
     */
    private actionFor;
    /** Read one task's record for a class, if it has any. */
    read(rootSessionId: string, taskId: string, failureClass: FailureClass): RecoveryRecord | undefined;
    /** Every record one Team root holds, for diagnostics and teardown. */
    of(rootSessionId: string): RecoveryRecord[];
    /**
     * Drop one Team's records when its Agent is gone.
     *
     * Called on Team release and Agent disposal against the Agent instance, so a
     * replacement Team on the same Session id does not inherit spent budgets.
     * @param rootSessionId - the Team Lead Session whose records are released.
     */
    forget(rootSessionId: string): void;
    /** Drop everything, for plugin teardown. */
    clear(): void;
}
