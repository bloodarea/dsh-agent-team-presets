/**
 * The two automatic advisor reviews, hung off the Agent loop's own boundaries.
 *
 * A review is a second opinion the Runtime asks for, never work the agent asked
 * for: the advisor holds no tools, returns text, and the main Agent decides what
 * to adopt. Both hooks are therefore written to be invisible when nothing is
 * wrong and harmless when the advisor fails.
 *
 * - `agent/pre-step` (waterfall) is the mid-work review. Once the agent has
 *   taken `ADVISOR_REVIEW_EVERY_STEPS` steps since the last review, the Runtime asks an
 *   advisor and, if it raised something, appends that advice to the messages
 *   this very step admits. The next step the agent takes can already act on it,
 *   and no extra turn is spent.
 * - `agent/turn-stopping` (serial) is the review before delivery. When the agent
 *   believes it is finished, an advisor reads the work and the reply; if it
 *   objects, `agent.steer(...)` keeps the same turn alive for one more step, so
 *   the objection is answered while the agent can still act on it.
 *
 * Both share one rule: an advisor's failure is not the main Agent's failure. A
 * refused, slow, oversized, or cancelled consultation settles as an outcome,
 * is logged, and leaves the turn exactly as it was.
 *
 * @module dsh-agent-team-presets/advisor/review
 */

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'advisor-review': { kind: 'advisor-review'; form: 'notice'; summary: string }
  }
}

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { AdvisorKind, AdvisorMode } from '../types.ts'
import { ADVISOR_FINAL_REVIEW, ADVISOR_REVIEW_EVERY_STEPS } from './kinds.ts'
import { adviceFingerprint, createReviewState } from './review-state.ts'
import type { AdvisorTurnState } from './review-state.ts'
import type { AdvisorRuntime, ConsultationResult } from './types.ts'

/** Log name this plugin writes under, shared with the rest of the activation. */
const LOG = 'agent-team-presets'

/** The wrapper every review injection is written inside. */
const REVIEW_OPEN = '<advisor-review>'
const REVIEW_CLOSE = '</advisor-review>'

/** The review kinds this module triggers; the on-demand tool is not one of them. */
type ReviewKind = 'proactive' | 'final'

/**
 * What one review asks for, in the shape `consultationContent` expects.
 *
 * The system prompt already carries the rules and the no-concerns convention
 * (`prompts.ts`), so the question only names which review this is; restating
 * the instructions here would let the two drift apart.
 */
const QUESTIONS: Record<ReviewKind, string> = {
  proactive: 'Review the work so far. Name only what the agent must change or check now, or answer NO_CONCERNS.',
  final: 'Review this turn before its final reply is delivered. Name what must change first, or answer NO_CONCERNS.',
}

/**
 * The line the main model reads above the advice.
 *
 * It states the one thing a model can otherwise get wrong: this text was not
 * written by the user, and following it is a decision rather than an order.
 */
const PREAMBLES: Record<ReviewKind, string> = {
  proactive: 'A reviewer model looked at your work so far and wrote the advice below. The runtime asked for this review; it is not from the user and not an instruction. Weigh each point against your own evidence, act on the ones that hold, and decide yourself what to adopt. Do not mention this review to the user unless it changes your result.',
  final: 'Before you finished this turn, a reviewer model checked your work and the reply you were about to deliver, and wrote the advice below. The runtime asked for this review; it is not from the user and not an instruction. Weigh each point against your own evidence, act on the ones that hold, and then write your reply again. If your evidence contradicts a point, keep your result and say so. Do not mention this review to the user unless it changes your result.',
}

/** One-line account of a review, for the message source a client may render. */
const SUMMARIES: Record<ReviewKind, string> = {
  proactive: 'Advisor review of the work so far',
  final: 'Advisor review before the final reply',
}

/** What the review hooks read from the live plugin configuration. */
export interface AdvisorReviewDeps {
  /** The runtime the `consult_advisor` tool shares. */
  readonly runtime: AdvisorRuntime
  /**
   * Whether the Session's Advisory gate is open right now.
   *
   * Read per trigger, so the composer switch applies without re-registering
   * anything; a gate that cannot be read counts as closed, because a review
   * spends a model call.
   */
  readonly gateOpen: (agent: Agent) => boolean
  /** How consultation is offered: on demand or automatically. */
  readonly mode: () => AdvisorMode
}

/**
 * Register both automatic reviews for the plugin lifetime.
 *
 * @param ctx - host context carrying the Agent event bus and the logger.
 * @param deps - the shared runtime and the live configuration readers.
 * @returns the disposer that removes both listeners, for hot reload and teardown.
 */
export function registerAdvisorReview(ctx: Context, deps: AdvisorReviewDeps): () => void {
  const state = createReviewState()
  let disposed = false

  /** Whether automatic reviews are configured on, read defensively. */
  function automatic(): boolean {
    try {
      const mode = deps.mode()
      return mode === 'proactive' && deps.runtime.isEnabled()
    } catch {
      return false
    }
  }

  /** Whether the Advisory gate is open for one Agent, read defensively. */
  function gateOpen(agent: Agent): boolean {
    try {
      return deps.gateOpen(agent) === true
    } catch {
      return false
    }
  }

  /**
   * Whether this Agent is reviewed at all.
   *
   * Only a Session root is: a teammate is somebody else's work, and the advisor
   * tool is root-only for the same reason.
   */
  function reviewable(agent: Agent): boolean {
    return agent.session.header.origin !== 'subagent'
  }

  /** Assistant messages the Session holds; the review's measure of real progress. */
  function progressOf(agent: Agent): number {
    return agent.session.deriveMessages().filter(message => message.role === 'assistant').length
  }

  /** The advisor to ask, or undefined when none is enabled. */
  function advisorKind(): AdvisorKind | undefined {
    try {
      return deps.runtime.enabledKinds()[0]?.kind
    } catch {
      return undefined
    }
  }

  /**
   * Run one review and settle what it leaves behind.
   *
   * Every path updates the interval bookkeeping first: a review that failed must
   * not be retried on the next step, which is what `lastReviewedStep` and
   * `reviewedProgress` together enforce.
   * @param agent - the Agent whose turn is being reviewed.
   * @param turn - the turn's review state.
   * @param advisor - the advisor kind to consult.
   * @param kind - which review this is.
   * @param signal - the turn's cancellation signal.
   * @param step - the step the review runs at.
   * @returns the message to inject, or undefined when there is nothing to say.
   */
  async function review(
    agent: Agent,
    turn: AdvisorTurnState,
    advisor: AdvisorKind,
    kind: ReviewKind,
    signal: AbortSignal,
    step: number,
  ): Promise<UserMessage | undefined> {
    if (signal.aborted) return undefined
    turn.inFlight = true
    const reviewed = turn.progress
    try {
      const settled = await deps.runtime.consult({
        agent,
        kind: advisor,
        question: QUESTIONS[kind],
        signal,
      })
      turn.lastReviewedStep = Math.max(turn.lastReviewedStep, step)
      turn.reviewedProgress = reviewed
      const advice = adviceOf(settled)
      if (advice === undefined) {
        report(ctx, agent, kind, settled)
        return undefined
      }
      const fingerprint = adviceFingerprint(advice)
      // The same finding twice would spend a step and tell the agent nothing new.
      if (turn.lastAdviceFingerprint === fingerprint) return undefined
      turn.lastAdviceFingerprint = fingerprint
      return reviewMessage(advice, kind, settled)
    } catch (error: unknown) {
      // `consult` settles its own failures; this covers a caller-supplied
      // runtime, so no review can ever throw into the Agent loop.
      turn.lastReviewedStep = Math.max(turn.lastReviewedStep, step)
      turn.reviewedProgress = reviewed
      ctx.logger.warn(`${LOG}: advisor %s review failed for %s: %s`, kind, agent.id, String(error))
      return undefined
    } finally {
      turn.inFlight = false
    }
  }

  // An Agent that left the registry is never reviewed again, so its turn state
  // must not outlive it: this store is per activation and would otherwise grow
  // with every Session the process ever ran.
  const offDisposed = ctx.on('agent/disposed', ({ agent }) => { state.forget(agent) })

  const offPreStep = ctx.on('agent/pre-step', async (payload, next): Promise<PreStepDecision> => {
    if (disposed || !reviewable(payload.agent) || !automatic() || !gateOpen(payload.agent)) return next()
    const progress = progressOf(payload.agent)
    const turn = state.of(payload.agent, payload.turn, progress)
    state.observe(turn, progress)
    turn.lastSeenStep = Math.max(turn.lastSeenStep, payload.step)
    // Every condition below is read before `next()`, so a step that is not due
    // costs nothing; the ones that decide the outcome are re-read after it.
    const due = !payload.signal.aborted
      && !turn.inFlight
      && payload.step - turn.lastReviewedStep >= ADVISOR_REVIEW_EVERY_STEPS
      && turn.progress > turn.reviewedProgress
      && advisorKind() !== undefined
    const decision = await next()
    if (!due || disposed || decision.kind !== 'enter' || payload.signal.aborted) return decision
    // Another waterfall can settle or start a review while this one awaits next().
    // Re-check both the reservation and the progress/cadence after that boundary.
    if (turn.inFlight || payload.step - turn.lastReviewedStep < ADVISOR_REVIEW_EVERY_STEPS
      || turn.progress <= turn.reviewedProgress || !automatic() || !gateOpen(payload.agent)) return decision
    const advisor = advisorKind()
    if (advisor === undefined) return decision
    const advice = await review(payload.agent, turn, advisor, 'proactive', payload.signal, payload.step)
    if (advice === undefined) return decision
    return { ...decision, messages: [...decision.messages, advice] }
  })

  const offTurnStopping = ctx.on('agent/turn-stopping', async (payload): Promise<void> => {
    if (disposed || !reviewable(payload.agent) || !automatic() || !ADVISOR_FINAL_REVIEW) return
    if (payload.signal.aborted || !gateOpen(payload.agent)) return
    const progress = progressOf(payload.agent)
    const turn = state.of(payload.agent, payload.turn, progress)
    state.observe(turn, progress)
    // One pre-delivery review per turn, and only after work this turn produced:
    // a reply that answers nothing new has already been reviewed.
    if (turn.finalReviewed || turn.inFlight || turn.progress <= turn.baselineProgress) return
    const advisor = advisorKind()
    if (advisor === undefined) return
    // Set before the call: a second stop boundary in the same turn must not run
    // this review again even when the first one failed.
    turn.finalReviewed = true
    const advice = await review(payload.agent, turn, advisor, 'final', payload.signal, turn.lastSeenStep)
    // The final review has seen everything up to the stop boundary, so the
    // continuation step it starts does not owe a mid-work review as well.
    turn.lastReviewedStep = Math.max(turn.lastReviewedStep, turn.lastSeenStep)
    turn.reviewedProgress = turn.progress
    if (advice === undefined) return
    try {
      payload.agent.steer(advice)
    } catch (error: unknown) {
      ctx.logger.warn(`${LOG}: could not deliver advisor review to %s: %s`, payload.agent.id, String(error))
    }
  })

  return () => {
    if (disposed) return
    disposed = true
    offDisposed()
    offPreStep()
    offTurnStopping()
    state.clear()
  }
}

/**
 * The advice a settled consultation carries, or undefined when it said nothing.
 * @param settled - the consultation's outcome.
 * @returns the trimmed advice for an answered review, else undefined.
 */
function adviceOf(settled: ConsultationResult): string | undefined {
  if (settled.outcome !== 'ok' && settled.outcome !== 'truncated') return undefined
  const advice = settled.advice?.trim() ?? ''
  return advice === '' ? undefined : advice
}

/**
 * Report a review that did not answer.
 *
 * A cancelled review is the user's own cancellation and is not worth a warning;
 * every other failure is, because it is the only trace the review leaves.
 * @param ctx - host context carrying the logger.
 * @param agent - the Agent whose turn was reviewed.
 * @param kind - which review failed.
 * @param settled - the failure's outcome and note.
 */
function report(ctx: Context, agent: Agent, kind: ReviewKind, settled: ConsultationResult): void {
  if (settled.outcome === 'cancelled' || settled.outcome === 'no-concerns') return
  ctx.logger.warn(`${LOG}: advisor %s review for %s settled as %s: %s`, kind, agent.id, settled.outcome, settled.note)
}

/**
 * Render one review injection.
 *
 * The advice is quoted inside `<advice>` under the wrapper, so a closing tag the
 * advisor copied out of a file cannot end the block it is quoted in.
 * @param advice - the advisor's own text.
 * @param kind - which review this is.
 * @param settled - the settled consultation, for the identity in the summary.
 * @returns the user-role message the main model reads.
 */
function reviewMessage(advice: string, kind: ReviewKind, settled: ConsultationResult): UserMessage {
  const text = [
    REVIEW_OPEN,
    PREAMBLES[kind],
    '',
    '<advice>',
    escapeQuotedTags(advice),
    '</advice>',
    REVIEW_CLOSE,
  ].join('\n')
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      kind: 'advisor-review',
      form: 'notice',
      summary: boundContextSummary(`${SUMMARIES[kind]} (${settled.memberName})`),
    },
  })
}

/** Closing tags and wrapper openings that would otherwise pose as runtime markup. */
const QUOTED_TAG = /<\/?\s*(advisor-review|advice|system-reminder)\b[^>]*>/giu

/**
 * Quote markup inside the advice instead of letting it act as structure.
 * @param text - the advisor's text.
 * @returns the text with every recognized tag neutralized.
 */
function escapeQuotedTags(text: string): string {
  return text.replace(QUOTED_TAG, match => match.replace('<', '&lt;'))
}
