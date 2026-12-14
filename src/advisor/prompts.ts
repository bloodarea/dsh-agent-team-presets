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
  /**
   * How the Session's images fared on this route.
   *
   * An image the request carries is announced so the advisor knows the blocks
   * below the text are the material it was asked about. One the route could not
   * take is announced too, because an advisor that answered as if it had seen a
   * screenshot it never received would be worse than one that says it could not.
   */
  readonly images?: { readonly attached: number; readonly dropped: number } | undefined
}): string {
  const body = input.transcript.trim() === '' ? EMPTY_TRANSCRIPT : input.transcript
  const focus = input.focus === undefined ? '' : `\n\nFocus: ${input.focus}`
  const images = imagesLine(input.images)
  return `${TRANSCRIPT_OPEN}\n${body}\n${TRANSCRIPT_CLOSE}${images}\n\nThe agent's question: ${input.question}${focus}\n\nGive the agent your advice now.`
}

/**
 * One line naming the images this request carries, and those it could not.
 * @param images - the attached and dropped counts, when the Session had images.
 * @returns the line, or the empty string when the Session had none.
 */
function imagesLine(images: { readonly attached: number; readonly dropped: number } | undefined): string {
  if (images === undefined) return ''
  const parts: string[] = []
  if (images.attached > 0) {
    parts.push(`${images.attached} image(s) from the user or a tool result follow this text as image blocks; reason about what they show.`)
  }
  if (images.dropped > 0) {
    parts.push(`${images.dropped} further image(s) could not be sent because this advisor's model route does not accept image input; say so if that limits your answer.`)
  }
  return parts.length === 0 ? '' : `\n\n${parts.join(' ')}`
}

/**
 * The transcript wrapper one capture is quoted inside.
 * @returns the opening and closing wrapper tags.
 */
export function transcriptWrapper(): { readonly open: string; readonly close: string } {
  return { open: TRANSCRIPT_OPEN, close: TRANSCRIPT_CLOSE }
}
