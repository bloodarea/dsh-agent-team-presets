/**
 * Failure classification and per-task recovery accounting.
 *
 * The Watchdog has to turn a bare failure into one of a few recovery moves, and
 * it has to remember how many times a task already tried. These tests pin the
 * acceptance matrix for `classifyFailure` (E01-E12) and the budget rules of
 * `FailureLedger`, because a wrong class silently sends the Leader into a retry
 * that cannot heal, or into giving up on work a single retry would have saved.
 *
 * Both modules are pure and synchronous, so every case here is a direct call
 * with no fake Host, which keeps each assertion traceable to a single fact.
 */
import { describe, expect, it } from 'vitest'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { classifyFailure, factsOfError } from '../src/failure-classify.ts'
import type { FailureClass, RecoveryAction } from '../src/failure-classify.ts'
import { FailureLedger } from '../src/failure-ledger.ts'

describe('classifyFailure classes', () => {
  it('E01 treats QUOTA as resource exhaustion', () => {
    // An explicit quota code means the account cannot serve the request, which
    // no amount of retrying on the same worker can change.
    expect(classifyFailure({ code: 'QUOTA' }).class).toBe('resource-exhaustion')
  })

  it('E02 treats ACCOUNT_QUOTA as resource exhaustion', () => {
    // ACCOUNT_QUOTA is the account-scoped spelling of the same exhausted budget.
    expect(classifyFailure({ code: 'ACCOUNT_QUOTA' }).class).toBe('resource-exhaustion')
  })

  it('E03 classifies a rate limit from either its code or a 429 status', () => {
    // The provider says "slow down" through a code and through HTTP 429, and both
    // routes must land on the same class so the retry policy is identical.
    expect(classifyFailure({ code: 'RATE_LIMIT' }).class).toBe('rate-limit')
    expect(classifyFailure({ httpStatus: 429 }).class).toBe('rate-limit')
  })

  it('E04 treats HTTP 402 as resource exhaustion', () => {
    // 402 means payment is required, which is resource pressure rather than a
    // transient fault the provider will heal on its own.
    expect(classifyFailure({ httpStatus: 402 }).class).toBe('resource-exhaustion')
  })

  it('E05 treats HTTP 500 as a transient upstream failure', () => {
    // A bare 500 is the provider's own fault and may heal on a retry.
    expect(classifyFailure({ httpStatus: 500 }).class).toBe('transient-upstream')
  })

  it('E06 treats gateway statuses 502, 503 and 504 as transient upstream failures', () => {
    // Bad gateway, unavailable and gateway timeout are all upstream wobbles that
    // a retry or a route change can plausibly survive.
    expect(classifyFailure({ httpStatus: 502 }).class).toBe('transient-upstream')
    expect(classifyFailure({ httpStatus: 503 }).class).toBe('transient-upstream')
    expect(classifyFailure({ httpStatus: 504 }).class).toBe('transient-upstream')
  })

  it('E07 classifies a timeout from either its code or HTTP 408', () => {
    // A timeout is a transport-level transient failure whether it arrives as a
    // provider code or as the matching request-timeout status.
    expect(classifyFailure({ code: 'TIMEOUT' }).class).toBe('transient-upstream')
    expect(classifyFailure({ httpStatus: 408 }).class).toBe('transient-upstream')
  })

  it('E08 treats a max-tokens stop reason as an execution budget failure', () => {
    // The transport ended normally, but the turn ran out of output room, so the
    // task needs a fresh execution context rather than a retry.
    expect(classifyFailure({ stopReason: 'max-tokens' }).class).toBe('execution-budget')
  })

  it('E09 treats CONTEXT_WINDOW_EXCEEDED as an execution budget failure', () => {
    // A spent context window cannot be refilled by asking the same worker again.
    expect(classifyFailure({ code: 'CONTEXT_WINDOW_EXCEEDED' }).class).toBe('execution-budget')
  })

  it('E10 classifies authentication failures as configuration', () => {
    // A bad or missing credential is a setup problem in both its code and 401
    // spelling, and retrying it unchanged cannot succeed.
    expect(classifyFailure({ code: 'AUTH' }).class).toBe('configuration')
    expect(classifyFailure({ httpStatus: 401 }).class).toBe('configuration')
  })

  it('E11 classifies an unknown model and HTTP 404 as configuration', () => {
    // Naming a model the provider does not have is a configuration mistake, and
    // an unplaced remaining 4xx is treated the same way because retrying it
    // unchanged cannot help.
    expect(classifyFailure({ code: 'UNKNOWN_MODEL' }).class).toBe('configuration')
    expect(classifyFailure({ httpStatus: 404 }).class).toBe('configuration')
  })

  it('E12 falls back to unknown for empty facts and an unmapped code', () => {
    // The honest answer when nothing identifies the failure is unknown, which
    // must never be silently upgraded to a retryable class.
    expect(classifyFailure({}).class).toBe('unknown')
    expect(classifyFailure({ code: 'SOMETHING_NEW' }).class).toBe('unknown')
  })
})

describe('classifyFailure precedence and policy', () => {
  it('lets an explicit code outrank a conflicting HTTP status', () => {
    // A 429 that carries QUOTA is an exhausted account, not a momentary rate
    // limit, so the code must win over the status.
    const verdict = classifyFailure({ code: 'QUOTA', httpStatus: 429 })
    expect(verdict.class).toBe('resource-exhaustion')
    expect(verdict.class).not.toBe('rate-limit')
  })

  it('maps each class to its documented recovery action', () => {
    // The recovery move is the whole point of classifying, so every class is
    // pinned to the move the Leader is told to take.
    const expected: Record<FailureClass, RecoveryAction> = {
      'resource-exhaustion': 'leader-takeover',
      'rate-limit': 'retry-same',
      'transient-upstream': 'retry-same',
      'execution-budget': 'new-worker',
      configuration: 'stop-and-report',
      unknown: 'inspect',
    }
    for (const [failureClass, recovery] of Object.entries(expected) as [FailureClass, RecoveryAction][]) {
      expect(classifyFailure({ code: codeFor(failureClass) }).recovery).toBe(recovery)
    }
  })

  it('marks only rate-limit and transient-upstream as retryable', () => {
    // Retryability is separate from the recovery move, and only the two classes
    // whose cause can heal by asking again may be retried automatically.
    expect(classifyFailure({ code: 'RATE_LIMIT' }).retryable).toBe(true)
    expect(classifyFailure({ httpStatus: 500 }).retryable).toBe(true)
    expect(classifyFailure({ code: 'QUOTA' }).retryable).toBe(false)
    expect(classifyFailure({ stopReason: 'max-tokens' }).retryable).toBe(false)
    expect(classifyFailure({ code: 'AUTH' }).retryable).toBe(false)
    expect(classifyFailure({}).retryable).toBe(false)
  })

  it('treats a refusal stop reason as unknown', () => {
    // A refusal is the model declining rather than an infrastructure fault, so
    // it is reported honestly as unknown instead of being misfiled as budget or
    // configuration.
    expect(classifyFailure({ stopReason: 'refusal' }).class).toBe('unknown')
  })

  it('always returns a non-empty basis naming the deciding fact', () => {
    // The notice quotes the basis, so it must be a real sentence fragment that
    // points at the code or HTTP status rather than an empty placeholder.
    const byCode = classifyFailure({ code: 'QUOTA' })
    expect(byCode.basis.length).toBeGreaterThan(0)
    expect(byCode.basis).toContain('QUOTA')

    const byStatus = classifyFailure({ httpStatus: 429 })
    expect(byStatus.basis.length).toBeGreaterThan(0)
    expect(byStatus.basis).toContain('429')

    const byStop = classifyFailure({ stopReason: 'max-tokens' })
    expect(byStop.basis.length).toBeGreaterThan(0)
    expect(byStop.basis).toContain('max-tokens')

    const unknownCode = classifyFailure({ code: 'SOMETHING_NEW' })
    expect(unknownCode.basis.length).toBeGreaterThan(0)
    expect(unknownCode.basis).toContain('SOMETHING_NEW')
  })
})

describe('factsOfError extraction', () => {
  it('reads the structured facts an LlmError carries', () => {
    // LlmError is the only error with provider facts, so every field it stated
    // must survive extraction and nothing extra may be invented.
    const facts = factsOfError(new LlmError('msg', 'RATE_LIMIT', { status: 429, providerRetryAfterMs: 5000 }))
    expect(facts).toEqual({ code: 'RATE_LIMIT', message: 'msg', httpStatus: 429, retryAfterMs: 5000 })
  })

  it('reads the code and message off a HarnessError', () => {
    // A HarnessError contributes its machine code so classification can route on
    // it, and it carries no HTTP status of its own.
    const facts = factsOfError(new HarnessError('bad', 'AUTH'))
    expect(facts.code).toBe('AUTH')
    expect(facts.message).toBe('bad')
    expect(facts.httpStatus).toBeUndefined()
  })

  it('keeps only the message of a plain Error', () => {
    // A plain Error has no machine code, and the extractor must not fabricate
    // one, so the result is the message alone.
    const facts = factsOfError(new Error('boom'))
    expect(facts).toEqual({ message: 'boom' })
    expect(facts.code).toBeUndefined()
  })

  it('does not throw on a bare string or undefined', () => {
    // The Watchdog captures whatever was thrown, so non-Error values must map to
    // safe facts instead of raising during classification.
    expect(factsOfError('oops')).toEqual({ message: 'oops' })
    expect(factsOfError(undefined)).toEqual({})
  })
})

describe('FailureLedger budgets', () => {
  it('allows a first transient-upstream retry on the same route', () => {
    // The first wobble is retryable, so the count starts at one and the ledger
    // advises the same route it just failed on.
    const ledger = new FailureLedger()
    const { record, duplicate } = ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    expect(duplicate).toBe(false)
    expect(record.attempts).toBe(1)
    expect(record.action).toBe('retry-same')
    expect(record.exhausted).toBe(false)
    expect(record.routes).toEqual(['a/m'])
  })

  it('switches route on the second transient-upstream failure of the same task', () => {
    // Once the same task has failed on one route and fails again on another, an
    // identical third attempt is not honest, so the ledger advises a route change.
    const ledger = new FailureLedger()
    ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    const { record } = ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'b/m' })
    expect(record.attempts).toBe(2)
    expect(record.routes).toEqual(['a/m', 'b/m'])
    expect(record.action).toBe('switch-route')
    expect(record.exhausted).toBe(false)
  })

  it('marks the third transient-upstream failure exhausted and stops', () => {
    // The transient budget is two attempts, so the third spends it and the task
    // must be reported rather than retried into a wall.
    const ledger = new FailureLedger()
    ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'b/m' })
    const { record } = ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'c/m' })
    expect(record.attempts).toBe(3)
    expect(record.exhausted).toBe(true)
    expect(record.action).toBe('stop-and-report')
  })

  it('asks the Leader to try an independent route on the first resource-exhaustion failure', () => {
    // The first failure is not a retry; it is what tells the Leader to look for
    // its own usable route. Only a failure on that attempt blocks the task.
    const ledger = new FailureLedger()
    const first = ledger.record('root', { taskId: 't', class: 'resource-exhaustion' })
    expect(first.record.attempts).toBe(1)
    expect(first.record.exhausted).toBe(false)
    expect(first.record.action).toBe('leader-takeover')
    // A second failure on the takeover route means the account really is out.
    const second = ledger.record('root', { taskId: 't', class: 'resource-exhaustion' })
    expect(second.record.attempts).toBe(2)
    expect(second.record.exhausted).toBe(true)
    expect(second.record.action).toBe('stop-and-report')
  })

  it('marks a first configuration failure exhausted because its limit is zero', () => {
    // A wrong key or missing permission is not a retry problem, so the first
    // failure already spends the configuration budget.
    const ledger = new FailureLedger()
    const { record } = ledger.record('root', { taskId: 't', class: 'configuration' })
    expect(record.exhausted).toBe(true)
    expect(record.action).toBe('stop-and-report')
  })

  it('gives execution-budget one replacement worker before exhausting', () => {
    // One fresh worker is the budget case's whole point, so the first failure
    // asks for a new worker and only the second is reported as exhausted.
    const ledger = new FailureLedger()
    const first = ledger.record('root', { taskId: 't', class: 'execution-budget' })
    expect(first.record.attempts).toBe(1)
    expect(first.record.action).toBe('new-worker')
    expect(first.record.exhausted).toBe(false)

    const second = ledger.record('root', { taskId: 't', class: 'execution-budget' })
    expect(second.record.attempts).toBe(2)
    expect(second.record.exhausted).toBe(true)
    expect(second.record.action).toBe('stop-and-report')
  })

  it('asks for inspection on the first unknown failure and reports on the second', () => {
    // The first unknown failure is not evidence of anything yet, so the advice is
    // to inspect. Repeating it is enough to stop and report instead of guessing.
    const ledger = new FailureLedger()
    const first = ledger.record('root', { taskId: 't', class: 'unknown' })
    expect(first.record.exhausted).toBe(false)
    expect(first.record.action).toBe('inspect')
    const second = ledger.record('root', { taskId: 't', class: 'unknown' })
    expect(second.record.exhausted).toBe(true)
    expect(second.record.action).toBe('stop-and-report')
  })
})

describe('FailureLedger isolation and bookkeeping', () => {
  it('keeps two Team roots with the same task id on separate budgets', () => {
    // Two Teams failing at once must never share a budget, so a same-named task
    // under another root starts its own count at one.
    const ledger = new FailureLedger()
    const first = ledger.record('root-a', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    const second = ledger.record('root-b', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    expect(first.record.attempts).toBe(1)
    expect(second.record.attempts).toBe(1)
  })

  it('keeps different classes of the same task on separate counts', () => {
    // A task can hit more than one kind of failure, and each class carries its
    // own budget, so a transient failure must not consume the rate-limit budget.
    const ledger = new FailureLedger()
    const transient = ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    const rate = ledger.record('root', { taskId: 't', class: 'rate-limit', route: 'a/m' })
    expect(transient.record.attempts).toBe(1)
    expect(rate.record.attempts).toBe(1)
    expect(transient.record.class).toBe('transient-upstream')
    expect(rate.record.class).toBe('rate-limit')
  })

  it('keeps counting across a worker replacement rather than resetting', () => {
    // What runs out of attempts is the task, not the agent, so a new owner
    // continues the same count instead of getting a fresh budget.
    const ledger = new FailureLedger()
    const first = ledger.record('root', { taskId: 't', class: 'transient-upstream', owner: 'w1' })
    const second = ledger.record('root', { taskId: 't', class: 'transient-upstream', owner: 'w2' })
    const third = ledger.record('root', { taskId: 't', class: 'transient-upstream', owner: 'w3' })
    expect(first.record.attempts).toBe(1)
    expect(second.record.attempts).toBe(2)
    expect(third.record.attempts).toBe(3)
    expect(third.record.owner).toBe('w3')
  })

  it('deduplicates a replayed signature without counting it twice', () => {
    // The Host may re-emit the same error, and a replay must report the existing
    // state unchanged instead of inflating the attempt count.
    const ledger = new FailureLedger()
    const first = ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'a/m', signature: 'sig-1' })
    const replay = ledger.record('root', { taskId: 't', class: 'transient-upstream', route: 'a/m', signature: 'sig-1' })
    expect(first.duplicate).toBe(false)
    expect(replay.duplicate).toBe(true)
    expect(replay.record.attempts).toBe(1)
  })

  it('forgets one root only and clears everything on request', () => {
    // Teardown must drop one Team's budgets without touching another live Team,
    // while a full clear drops both.
    const ledger = new FailureLedger()
    ledger.record('root-a', { taskId: 't', class: 'transient-upstream', route: 'a/m' })
    ledger.record('root-b', { taskId: 't', class: 'transient-upstream', route: 'a/m' })

    ledger.forget('root-a')
    expect(ledger.of('root-a')).toHaveLength(0)
    expect(ledger.of('root-b')).toHaveLength(1)
    expect(ledger.read('root-b', 't', 'transient-upstream')?.attempts).toBe(1)

    ledger.clear()
    expect(ledger.of('root-b')).toHaveLength(0)
    expect(ledger.read('root-b', 't', 'transient-upstream')).toBeUndefined()
  })
})

/** Select one representative code per class so the recovery table can be driven from real facts. */
function codeFor(failureClass: FailureClass): string {
  switch (failureClass) {
    case 'resource-exhaustion': return 'QUOTA'
    case 'rate-limit': return 'RATE_LIMIT'
    case 'transient-upstream': return 'TIMEOUT'
    case 'execution-budget': return 'CONTEXT_WINDOW_EXCEEDED'
    case 'configuration': return 'AUTH'
    case 'unknown': return 'SOMETHING_NEW'
  }
}
