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
/**
 * Create the review state one activation owns.
 *
 * Keyed by Agent identity, so two Agents never share a turn counter; an Agent
 * is dropped when it leaves the registry, so a Session that goes away leaves
 * nothing behind.
 * @returns the state store the review hooks read.
 */
export function createReviewState() {
    const turns = new Map();
    return {
        of(agent, turn, progress) {
            const existing = turns.get(agent);
            if (existing !== undefined && existing.turn === turn)
                return existing;
            const state = {
                turn,
                lastSeenStep: 0,
                lastReviewedStep: 0,
                finalReviewed: false,
                inFlight: false,
                lastAdviceFingerprint: undefined,
                baselineProgress: progress,
                progress,
                reviewedProgress: progress,
            };
            turns.set(agent, state);
            return state;
        },
        observe(state, progress) {
            if (progress > state.progress)
                state.progress = progress;
        },
        forget(agent) {
            turns.delete(agent);
        },
        clear() {
            turns.clear();
        },
    };
}
/**
 * Fingerprint one piece of advice, so the same finding is recognised as the
 * same finding regardless of surrounding whitespace.
 * @param advice - the advisor's text.
 * @returns a short, stable digest of the normalized text.
 */
export function adviceFingerprint(advice) {
    const normalized = advice.trim().replace(/\s+/gu, ' ');
    // FNV-1a over UTF-16 code units: short, dependency-free, and enough to tell
    // two pieces of advisor text apart within one conversation.
    let hash = 0x811c9dc5;
    for (let index = 0; index < normalized.length; index += 1) {
        hash ^= normalized.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `${normalized.length.toString(36)}:${hash.toString(36)}`;
}
