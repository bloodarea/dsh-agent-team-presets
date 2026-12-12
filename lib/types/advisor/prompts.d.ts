/**
 * The text of one consultation request.
 *
 * The plugin registry owns the system prompts; this module only formats the
 * captured transcript and question shared by tools and Runtime reviews.
 *
 * A review may not need to speak at all. Its prompt asks for
 * {@link NO_CONCERNS_MARKER} and nothing else when nothing is worth changing;
 * the runtime turns that answer into the `no-concerns` outcome instead of
 * injecting an empty review into the main Agent's conversation.
 *
 * @module dsh-agent-team-presets/advisor/prompts
 */
import type { AdvisorKind } from '../types.ts';
/** What an advisor answers when it has nothing to add. */
export declare const NO_CONCERNS_MARKER = "NO_CONCERNS";
/**
 * Whether an advisor answered the review's no-concerns convention.
 *
 * Markdown emphasis or closing punctuation around the marker still counts: the
 * advisor answered the question, and the runtime must not inject a formatting
 * difference as advice.
 * @param advice - the advisor's answer text.
 * @returns whether the answer is the no-concerns marker.
 */
export declare function isNoConcerns(advice: string): boolean;
/**
 * The user-role content of one consultation: the quoted transcript, the agent's
 * question, the optional focus, and the note that closes the request.
 * @param input - what to ask and which consultation this is.
 * @returns the request content for one advisor call.
 */
export declare function consultationContent(input: {
    /** The captured transcript; empty renders its placeholder. */
    readonly transcript: string;
    readonly question: string;
    readonly focus?: string | undefined;
    readonly kind: AdvisorKind;
    /**
     * How the Session's images fared on this route.
     *
     * An image the request carries is announced so the advisor knows the blocks
     * below the text are the material it was asked about. One the route could not
     * take is announced too, because an advisor that answered as if it had seen a
     * screenshot it never received would be worse than one that says it could not.
     */
    readonly images?: {
        readonly attached: number;
        readonly dropped: number;
    } | undefined;
}): string;
/**
 * The transcript wrapper one capture is quoted inside.
 * @returns the opening and closing wrapper tags.
 */
export declare function transcriptWrapper(): {
    readonly open: string;
    readonly close: string;
};
