/**
 * Deterministic failure classification for a Team member's failed turn.
 *
 * A Leader that only sees "the worker failed" has no way to choose between
 * retrying, switching routes, replacing the worker, or taking the work itself.
 * Every one of those is right for some failures and wrong for others, and the
 * difference is carried by the failure's own machine code and HTTP status, not
 * by its prose. This module reads those facts and returns one class plus the
 * recovery move that class calls for.
 *
 * Nothing here calls a model. The classification is a pure function over the
 * facts the Harness already recorded, which is what keeps the Watchdog outside
 * the reasoning path and costs no tokens.
 *
 * @module dsh-agent-team-presets/failure-classify
 */
/** The five failure families plus the honest "we do not know" answer. */
export type FailureClass = 'resource-exhaustion' | 'rate-limit' | 'transient-upstream' | 'execution-budget' | 'configuration' | 'unknown';
/** What the Leader should do about one class. The Leader still decides. */
export type RecoveryAction = 'retry-same' | 'switch-route' | 'leader-takeover' | 'new-worker' | 'stop-and-report' | 'inspect';
/** The normalized facts one classification reads. All optional but the actor. */
export interface FailureFacts {
    /** Stable provider-neutral error code, when the failure carried one. */
    readonly code?: string;
    /** Provider or runtime message, already safe to keep as diagnostics. */
    readonly message?: string;
    /** HTTP status of the failed provider request, when known. */
    readonly httpStatus?: number;
    /** Provider-requested wait before retrying, in milliseconds. */
    readonly retryAfterMs?: number;
    /** The member's terminal stop reason, when the turn ended rather than just errored. */
    readonly stopReason?: string;
}
/** One classification result. */
export interface FailureVerdict {
    readonly class: FailureClass;
    /** The default recovery move for this class. */
    readonly recovery: RecoveryAction;
    /**
     * Whether another attempt on the same worker and route can plausibly succeed.
     *
     * False means a retry buys nothing — an exhausted account, a bad key, or a
     * spent context window does not heal by asking again.
     */
    readonly retryable: boolean;
    /** The fact that decided the class, so the notice can quote it. */
    readonly basis: string;
}
/**
 * Classify one failure from its normalized facts.
 *
 * The decision order matters. An explicit code is the provider's own diagnosis
 * and outranks an HTTP status, because a 429 that carries `QUOTA` is an
 * exhausted account, not a momentary rate limit. A terminal stop reason covers
 * the cases a code cannot: a turn that ran out of output tokens ends normally
 * from the transport's view but not for the task.
 * @param facts - the recorded failure facts.
 * @returns the verdict, always defined; unknown inputs classify as unknown.
 */
export declare function classifyFailure(facts: FailureFacts): FailureVerdict;
/**
 * Extract the facts one thrown value carries.
 *
 * `LlmError` is the only error that carries the structured provider facts, so it
 * is read first; any other error contributes its message and code. Nothing here
 * invents a status or a retry delay that the error did not state.
 * @param error - the thrown value captured from `agent/error`.
 * @returns the facts available on that value.
 */
export declare function factsOfError(error: unknown): FailureFacts;
