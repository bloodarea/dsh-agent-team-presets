/**
 * Capture what one advisor may see of a Session.
 *
 * An advisor is a second opinion: it receives the user's own words, the images
 * the user attached, the main Agent's text and tool calls, and the results those
 * calls returned. Everything else stays home — reasoning blocks, injected
 * reminders, review injections, and the Watchdog's notices are not the
 * conversation the user asked about, and forwarding an injection would let a
 * producer's text reach a second model as if it were context.
 *
 * Images travel as their own references, never as characters. A screenshot or a
 * design the user attached is often the whole question, so it is handed to the
 * request as an `image` block when the configured route accepts images; the
 * runtime drops them otherwise and says so, rather than silently consulting a
 * model that cannot see them. The character budget therefore bounds the text
 * only, and every kept image is announced in the text so the advisor knows it
 * is there.
 *
 * The capture is bounded by characters, not tokens: the budget is the member's
 * own `maxContextChars` (or the global default), so the same Session can feed a
 * small advisor and a large one. When the transcript does not fit, the first
 * user message and the newest tail are kept, and one marker accounts for every
 * message the budget left out.
 *
 * @module dsh-agent-team-presets/advisor/capture
 */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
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
/** One bounded transcript body, before the images are attached. */
export interface BoundedTranscript {
    /** Captured messages, oldest first. */
    readonly text: string;
    /** Captured messages the budget left out; 0 when everything fit. */
    readonly omittedMessages: number;
}
/** One bounded transcript, ready to be quoted to an advisor. */
export interface AdvisorTranscript extends BoundedTranscript {
    /**
     * Images the user attached, in Session order, newest last.
     *
     * They are references, not bytes: the request carries them as `image` blocks
     * and the adapter resolves the bytes. An offloaded image is still listed — the
     * text announces it — but it is not sent, because its bytes are no longer
     * routed to a provider.
     */
    readonly images: readonly ImageAttachmentRef[];
}
/**
 * Read one Session's derived history and capture it for an advisor.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @param options - the character budget for the captured transcript.
 * @returns the bounded transcript and how many messages it left out.
 */
export declare function captureTranscript(messages: readonly Message[], options: CaptureOptions): AdvisorTranscript;
/**
 * Every image the user attached that a request may still carry.
 *
 * Only user messages are read: an image the assistant produced is its own
 * output, not the material the user asked about. An offloaded image keeps its
 * place in the text but not its bytes, so it is not returned here.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @returns the image references, in Session order.
 */
export declare function captureImages(messages: readonly Message[]): ImageAttachmentRef[];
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
export declare function serializeCaptured(entries: readonly CapturedMessage[], maxChars: number): BoundedTranscript;
/**
 * The marker one bounded transcript writes where messages were left out.
 * @param count - how many captured messages the budget dropped.
 * @returns the model-facing marker line.
 */
export declare function omittedMarker(count: number): string;
