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

import { LlmError } from '@deepseek-ai/dsh-llm'
import type { LlmFailure } from '@deepseek-ai/dsh-llm'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** The five failure families plus the honest "we do not know" answer. */
export type FailureClass =
  | 'resource-exhaustion'
  | 'rate-limit'
  | 'transient-upstream'
  | 'execution-budget'
  | 'configuration'
  | 'unknown'

/** What the Leader should do about one class. The Leader still decides. */
export type RecoveryAction =
  | 'retry-same'
  | 'switch-route'
  | 'leader-takeover'
  | 'new-worker'
  | 'stop-and-report'
  | 'inspect'

/** The normalized facts one classification reads. All optional but the actor. */
export interface FailureFacts {
  /** Stable provider-neutral error code, when the failure carried one. */
  readonly code?: string
  /** Provider or runtime message, already safe to keep as diagnostics. */
  readonly message?: string
  /** HTTP status of the failed provider request, when known. */
  readonly httpStatus?: number
  /** Provider-requested wait before retrying, in milliseconds. */
  readonly retryAfterMs?: number
  /** The member's terminal stop reason, when the turn ended rather than just errored. */
  readonly stopReason?: string
}

/** One classification result. */
export interface FailureVerdict {
  readonly class: FailureClass
  /** The default recovery move for this class. */
  readonly recovery: RecoveryAction
  /**
   * Whether another attempt on the same worker and route can plausibly succeed.
   *
   * False means a retry buys nothing — an exhausted account, a bad key, or a
   * spent context window does not heal by asking again.
   */
  readonly retryable: boolean
  /** The fact that decided the class, so the notice can quote it. */
  readonly basis: string
}

/** Codes that mean the account or its quota cannot serve this request. */
const RESOURCE_CODES: ReadonlySet<string> = new Set([
  'QUOTA', 'ACCOUNT_QUOTA',
])

/** Codes that mean the provider asked us to slow down. */
const RATE_CODES: ReadonlySet<string> = new Set(['RATE_LIMIT'])

/** Codes that mean the provider or transport failed in a way that may heal. */
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  'SERVER', 'TRANSPORT', 'TIMEOUT', 'STREAM_CLOSED', 'MALFORMED_RESPONSE', 'EMPTY_RESPONSE', 'PI_AI_ERROR',
])

/** Codes that mean the current execution context cannot carry the task further. */
const BUDGET_CODES: ReadonlySet<string> = new Set([
  'CONTEXT_WINDOW_EXCEEDED', 'MODEL_SWITCH_COMPACTION_FAILED',
])

/** Codes that mean configuration, credentials, or permissions are wrong. */
const CONFIG_CODES: ReadonlySet<string> = new Set([
  'AUTH', 'INVALID_CREDENTIAL', 'MISSING_CREDENTIAL', 'NO_CREDENTIAL_STORE',
  'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID', 'CLIENT_UPGRADE_REQUIRED',
  'UNKNOWN_MODEL', 'MODEL_UNSUPPORTED', 'INVALID_MODEL_CONTEXT', 'INVALID_MODEL_INFO',
  'INVALID_MODEL_MAX_TOKENS', 'INVALID_MODEL_REASONING', 'INVALID_CONFIG', 'INVALID_REQUEST',
  'INVALID_PREPARED_CALL', 'INVALID_ADAPTER', 'INVALID_CATALOG', 'INVALID_DISCOVERY',
  'INVALID_DIRECTORY', 'INVALID_REPLAY_STATE', 'NO_ADAPTER', 'NO_DISCOVERY',
  'DISCOVERY_FAILED', 'DISCOVERY_UNSUPPORTED', 'DUPLICATE_ADAPTER', 'DUPLICATE_DIRECTORY',
  'DUPLICATE_DISCOVERY', 'FILES_API', 'UNSUPPORTED_CONTENT', 'UNSUPPORTED_OPTION',
  'UNSUPPORTED_REASONING_EFFORT', 'UNSTORABLE_PROVIDER_ID', 'REQUEST_EXTENSION',
  'REQUEST_HEADERS', 'REGISTRATION_DISPOSED',
])

/** The recovery move each class defaults to, before attempt counting. */
const DEFAULT_RECOVERY: Record<FailureClass, RecoveryAction> = {
  'resource-exhaustion': 'leader-takeover',
  'rate-limit': 'retry-same',
  'transient-upstream': 'retry-same',
  'execution-budget': 'new-worker',
  'configuration': 'stop-and-report',
  unknown: 'inspect',
}

/** Whether a class can heal by asking again on the same route. */
const RETRYABLE: Record<FailureClass, boolean> = {
  'resource-exhaustion': false,
  'rate-limit': true,
  'transient-upstream': true,
  'execution-budget': false,
  'configuration': false,
  unknown: false,
}

/** Build one verdict for a class, naming the fact that decided it. */
function verdict(failureClass: FailureClass, basis: string): FailureVerdict {
  return { class: failureClass, recovery: DEFAULT_RECOVERY[failureClass], retryable: RETRYABLE[failureClass], basis }
}

/**
 * Map an HTTP status to a class when no specific code decided it.
 *
 * The ranges follow the meaning the provider intends: payment and rate codes are
 * resource pressure, server and gateway codes are the provider's own fault, and
 * the remaining client errors mean the request or its credentials are wrong.
 * @param status - the HTTP status of the failed request.
 * @returns the class, or undefined for a status this table does not place.
 */
function classOfStatus(status: number): FailureClass | undefined {
  if (status === 402) return 'resource-exhaustion'
  if (status === 429) return 'rate-limit'
  if (status === 401 || status === 403) return 'configuration'
  if (status === 408) return 'transient-upstream'
  if (status >= 500) return 'transient-upstream'
  // A remaining 4xx is the request or its configuration, not the provider's
  // health: retrying it unchanged cannot help.
  if (status >= 400) return 'configuration'
  return undefined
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
export function classifyFailure(facts: FailureFacts): FailureVerdict {
  const code = facts.code
  if (code !== undefined) {
    if (RESOURCE_CODES.has(code)) return verdict('resource-exhaustion', `code ${code}`)
    if (RATE_CODES.has(code)) return verdict('rate-limit', `code ${code}`)
    if (BUDGET_CODES.has(code)) return verdict('execution-budget', `code ${code}`)
    if (TRANSIENT_CODES.has(code)) return verdict('transient-upstream', `code ${code}`)
    if (CONFIG_CODES.has(code)) return verdict('configuration', `code ${code}`)
  }
  if (facts.httpStatus !== undefined) {
    const byStatus = classOfStatus(facts.httpStatus)
    if (byStatus !== undefined) return verdict(byStatus, `HTTP ${facts.httpStatus}`)
  }
  if (facts.stopReason === 'max-tokens') return verdict('execution-budget', 'stop reason max-tokens')
  // An aborted turn is not a failure the Watchdog acts on; the caller filters it
  // out before asking, so reaching here means the facts were genuinely unknown.
  if (facts.stopReason === 'refusal') {
    // A refusal is the model declining, not an infrastructure fault. It is not
    // one of the five classes, so it is reported as unknown rather than misfiled.
    return verdict('unknown', 'model refused the task')
  }
  return verdict('unknown', code === undefined ? 'no machine-readable cause' : `unmapped code ${code}`)
}

/**
 * Extract the facts one thrown value carries.
 *
 * `LlmError` is the only error that carries the structured provider facts, so it
 * is read first; any other error contributes its message and code. Nothing here
 * invents a status or a retry delay that the error did not state.
 * @param error - the thrown value captured from `agent/error`.
 * @returns the facts available on that value.
 */
export function factsOfError(error: unknown): FailureFacts {
  if (error instanceof LlmError) {
    const failure: LlmFailure = error.failure
    return {
      code: failure.code,
      message: failure.message,
      ...failure.status === undefined ? {} : { httpStatus: failure.status },
      ...failure.providerRetryAfterMs === undefined ? {} : { retryAfterMs: failure.providerRetryAfterMs },
    }
  }
  if (error instanceof HarnessError) {
    return { code: error.code, message: error.message }
  }
  if (error instanceof Error) return { message: error.message }
  if (typeof error === 'string') return { message: error }
  return {}
}
