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

import type { AdvisorKind } from '../types.ts'

/** What an advisor answers when it has nothing to add. */
export const NO_CONCERNS_MARKER = 'NO_CONCERNS'

/** The transcript wrapper this module writes; quoted content cannot close it (see capture). */
const TRANSCRIPT_OPEN = '<transcript>'
const TRANSCRIPT_CLOSE = '</transcript>'
/** What a capture with nothing in it is rendered as. */
const EMPTY_TRANSCRIPT = '(no messages captured yet)'

/**
 * Whether an advisor answered the review's no-concerns convention.
 *
 * Markdown emphasis or closing punctuation around the marker still counts: the
 * advisor answered the question, and the runtime must not inject a formatting
 * difference as advice.
 * @param advice - the advisor's answer text.
 * @returns whether the answer is the no-concerns marker.
 */
export function isNoConcerns(advice: string): boolean {
  return advice.replace(/^[*_`\s]+|[*_`.!\s]+$/gu, '') === NO_CONCERNS_MARKER
}

/**
 * The user-role content of one consultation: the quoted transcript, the agent's
 * question, the optional focus, and the note that closes the request.
 * @param input - what to ask and which consultation this is.
 * @returns the request content for one advisor call.
 */
export function consultationContent(input: {
  /** The captured transcript; empty renders its placeholder. */
  readonly transcript: string
  readonly question: string
  readonly focus?: string | undefined
  readonly kind: AdvisorKind
}): string {
  const body = input.transcript.trim() === '' ? EMPTY_TRANSCRIPT : input.transcript
  const focus = input.focus === undefined ? '' : `\n\nFocus: ${input.focus}`
  return `${TRANSCRIPT_OPEN}\n${body}\n${TRANSCRIPT_CLOSE}\n\nThe agent's question: ${input.question}${focus}\n\nGive the agent your advice now.`
}

/**
 * The transcript wrapper one capture is quoted inside.
 * @returns the opening and closing wrapper tags.
 */
export function transcriptWrapper(): { readonly open: string; readonly close: string } {
  return { open: TRANSCRIPT_OPEN, close: TRANSCRIPT_CLOSE }
}