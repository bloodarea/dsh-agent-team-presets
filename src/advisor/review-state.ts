/**
 * The bookkeeping one Session's automatic advisor reviews need.
 *
 * A review is an out-of-band model call hung off the Agent loop's own step and
 * turn boundaries, so nothing about it is durable: whether a review is due is
 * decided from what this process has already done in the current turn. The
 * state is therefore per Agent and per turn, and it is replaced when the turn
 * number moves on.
 *
 * The facts kept here exist to stop a review repeating itself:
 *
 * - `lastReviewedStep` is where the step count restarts. A review, including a
 *   review that failed, moves it to the step it ran at, so the next one waits a
 *   full interval instead of firing again on every step.
 * - `finalReviewed` is the one review a turn gets before its reply leaves.
 * - `progress` / `reviewedProgress` are how much the agent has actually
 *   produced. A review that found nothing to change, or that failed, is not
 *   paid for again until the agent has done something new.
 * - `lastAdviceFingerprint` is the advice already injected, so the same finding
 *   is not appended to the conversation twice.
 *
 * @module dsh-agent-team-presets/advisor/review-state
 */

import type { Agent } from '@deepseek-ai/dsh-agent'

/** What one Agent's current turn has already had reviewed, and how far it has got. */
export interface AdvisorTurnState {
  /** The turn this state belongs to; a different turn starts over. */
  readonly turn: number
  /** Highest step number this turn has proposed a step at. */
  lastSeenStep: number
  /** Step the step count restarts from: the turn start, or the latest review. */
  lastReviewedStep: number
  /** Whether the pre-delivery review already ran in this turn. */
  finalReviewed: boolean
  /** Whether a review is running right now, so a nested trigger cannot start a second. */
  inFlight: boolean
  /** Fingerprint of the advice already injected, so one finding is not injected twice. */
  lastAdviceFingerprint: string | undefined
  /** Assistant messages the Session already held when this turn started. */
  readonly baselineProgress: number
  /** Highest assistant-message count observed in this turn. */
  progress: number
  /** Assistant-message count at the latest settled review attempt. */
  reviewedProgress: number
}

/** Per-Agent review bookkeeping, one turn at a time. */
export interface AdvisorReviewState {
  /**
   * The state of one Agent's turn, created fresh when the turn is new.
   * @param agent - the Agent being reviewed.
   * @param turn - the turn the loop is in.
   * @param progress - assistant messages the Session holds right now.
   * @returns the live state for that turn.
   */
  of(agent: Agent, turn: number, progress: number): AdvisorTurnState
  /**
   * Raise the turn's progress watermark; it never moves backwards.
   * @param state - the turn's state.
   * @param progress - assistant messages the Session holds right now.
   */
  observe(state: AdvisorTurnState, progress: number): void
  /**
   * Drop one Agent's state, for an Agent that left the registry.
   * @param agent - the Agent leaving the registry.
   */
  forget(agent: Agent): void
  /** Drop every Agent's state, for teardown. */
  clear(): void
}

/**
 * Create the review state one activation owns.
 *
 * Keyed by Agent identity, so two Agents never share a turn counter; an Agent
 * is dropped when it leaves the registry, so a Session that goes away leaves
 * nothing behind.
 * @returns the state store the review hooks read.
 */
export function createReviewState(): AdvisorReviewState {
  const turns = new Map<Agent, AdvisorTurnState>()
  return {
    of(agent: Agent, turn: number, progress: number): AdvisorTurnState {
      const existing = turns.get(agent)
      if (existing !== undefined && existing.turn === turn) return existing
      const state: AdvisorTurnState = {
        turn,
        lastSeenStep: 0,
        lastReviewedStep: 0,
        finalReviewed: false,
        inFlight: false,
        lastAdviceFingerprint: undefined,
        baselineProgress: progress,
        progress,
        reviewedProgress: progress,
      }
      turns.set(agent, state)
      return state
    },
    observe(state: AdvisorTurnState, progress: number): void {
      if (progress > state.progress) state.progress = progress
    },
    forget(agent: Agent): void {
      turns.delete(agent)
    },
    clear(): void {
      turns.clear()
    },
  }
}

/**
 * Fingerprint one piece of advice, so the same finding is recognised as the
 * same finding regardless of surrounding whitespace.
 * @param advice - the advisor's text.
 * @returns a short, stable digest of the normalized text.
 */
export function adviceFingerprint(advice: string): string {
  const normalized = advice.trim().replace(/\s+/gu, ' ')
  // FNV-1a over UTF-16 code units: short, dependency-free, and enough to tell
  // two pieces of advisor text apart within one conversation.
  let hash = 0x811c9dc5
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${normalized.length.toString(36)}:${hash.toString(36)}`
}
