/**
 * Capture what one advisor may see of a Session.
 *
 * An advisor is a text-only second opinion: it receives the user's own words,
 * the main Agent's text and tool calls, and the results those calls returned.
 * Everything else stays home — reasoning blocks, injected reminders, review
 * injections, and the Watchdog's notices are not the conversation the user
 * asked about, and forwarding an injection would let a producer's text reach a
 * second model as if it were context.
 *
 * The capture is bounded by characters, not tokens: the budget is the member's
 * own `maxContextChars` (or the global default), so the same Session can feed a
 * small advisor and a large one. When the transcript does not fit, the first
 * user message and the newest tail are kept, and one marker accounts for every
 * message the budget left out.
 *
 * @module dsh-agent-team-presets/advisor/capture
 */
import type { Message } from '@deepseek-ai/dsh-llm';
/** Cap on one tool call's raw arguments, so one call cannot spend the whole budget. */
export declare const MAX_TOOL_ARGUMENT_CHARS = 1200;
/** Cap on one tool result, for the same reason. */
export declare const MAX_TOOL_RESULT_CHARS = 4000;
/** One captured message, already rendered inside its wrapper tags. */
export interface CapturedMessage {
    readonly role: 'user' | 'assistant' | 'tool';
    /** Wrapper-tagged text, with content-derived closing tags escaped. */
    readonly text: string;
}
/** Budget for one capture. */
export interface CaptureOptions {
    /** Character budget for the rendered transcript. */
    readonly maxChars: number;
}
/** One bounded transcript, ready to be quoted to an advisor. */
export interface AdvisorTranscript {
    /** Captured messages, oldest first. */
    readonly text: string;
    /** Captured messages the budget left out; 0 when everything fit. */
    readonly omittedMessages: number;
}
/**
 * Read one Session's derived history and capture it for an advisor.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @param options - the character budget for the captured transcript.
 * @returns the bounded transcript and how many messages it left out.
 */
export declare function captureTranscript(messages: readonly Message[], options: CaptureOptions): AdvisorTranscript;
/**
 * Capture the messages an advisor may see, skipping everything else.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @returns one rendered entry per captured message, in Session order.
 */
export declare function captureMessages(messages: readonly Message[]): CapturedMessage[];
/**
 * Bound captured entries to a character budget.
 *
 * Everything fits until the budget is exceeded. After that the first user
 * message is the head and the newest messages fill the tail; the newest message
 * alone is cut rather than dropped, because the latest evidence is the most
 * useful thing an advisor can read.
 * @param entries - captured entries in Session order.
 * @param maxChars - character budget; a non-positive value keeps everything.
 * @returns the bounded transcript and the omitted-message count.
 */
export declare function serializeCaptured(entries: readonly CapturedMessage[], maxChars: number): AdvisorTranscript;
/**
 * The marker one bounded transcript writes where messages were left out.
 * @param count - how many captured messages the budget dropped.
 * @returns the model-facing marker line.
 */
export declare function omittedMarker(count: number): string;
