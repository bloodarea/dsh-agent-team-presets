/**
 * Capture what one advisor may see of a Session.
 *
 * An advisor is a second opinion: it receives the user's own words, the images
 * the user attached or a tool result produced, the main Agent's text and tool
 * calls, and the results those calls returned. Everything else stays home —
 * reasoning blocks, injected reminders, review injections, and the Watchdog's
 * notices are not the conversation the user asked about, and forwarding an
 * injection would let a producer's text reach a second model as if it were
 * context.
 *
 * Images travel as their own references, never as characters. A screenshot or a
 * design the user attached, or a screenshot a tool captured, is often the whole
 * question, so it is handed to the request as an `image` block when the
 * configured route accepts images; the runtime drops them otherwise and says
 * so, rather than silently consulting a model that cannot see them. The
 * character budget therefore bounds the text only, and every image keeps a
 * numbered placeholder in the text so the advisor knows where it sits. The
 * capture forwards at most the newest {@link MAX_FORWARDED_IMAGES} distinct
 * images within {@link MAX_FORWARDED_IMAGE_BYTES}; an image it does not forward
 * still leaves a placeholder naming it and how many were not sent.
 *
 * Non-text blocks are never silently dropped: text blocks are text, a file
 * block is its metadata (never its bytes), and an unknown block type leaves an
 * `<unsupported-block>` marker so the advisor at least knows something was
 * there.
 *
 * The capture is bounded by characters, not tokens: the budget is the member's
 * own `maxContextChars` (or the global default), so the same Session can feed a
 * small advisor and a large one. When the transcript does not fit, the first
 * user message and the newest tail are kept, and one marker accounts for every
 * message the budget left out.
 *
 * @module dsh-agent-team-presets/advisor/capture
 */

import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { AssistantMessage, ContentBlock, ImageBlock, Message, ToolResultMessage, UserMessage } from '@deepseek-ai/dsh-llm'

/**
 * User-role sources that are not the user's own words.
 *
 * A review injection and a Watchdog notice are written as user-role messages so
 * the main model reads them at its next step; a second model must not treat
 * either as the task, and re-capturing a review would let consultations feed on
 * each other.
 */
const FOREIGN_USER_SOURCES: readonly string[] = [
  'advisor-review',
  'team-watchdog',
  'subagent-settled',
]

/** Opening tag a proactive review writes; user text carrying it is an injection too. */
const REVIEW_OPENING = '<advisor-review>'

/** Cap on one tool call's raw arguments, so one call cannot spend the whole budget. */
export const MAX_TOOL_ARGUMENT_CHARS = 1_200

/** Cap on the text characters of one tool result, for the same reason; markers do not count. */
export const MAX_TOOL_RESULT_CHARS = 4_000

/** How many distinct images one consultation forwards; the newest win. */
export const MAX_FORWARDED_IMAGES = 8

/** Byte ceiling for the forwarded images; the newest that fit win. */
export const MAX_FORWARDED_IMAGE_BYTES = 16 * 1024 * 1024

/**
 * Wrapper tags the transcript writes.
 *
 * A literal closing tag inside quoted content is escaped, so a file or tool
 * result cannot end the wrapper it is quoted in. An opening tag is left alone:
 * it cannot close one.
 */
const WRAPPER_CLOSING_TAG = /<\/\s*(transcript|user|assistant|tool_call|tool_result)\b[^>]*>/giu

/** One captured message, already rendered inside its wrapper tags. */
export interface CapturedMessage {
  readonly role: 'user' | 'assistant' | 'tool'
  /** Wrapper-tagged text, with content-derived closing tags escaped. */
  readonly text: string
}

/** Budget for one capture. */
export interface CaptureOptions {
  /** Character budget for the rendered transcript. */
  readonly maxChars: number
}

/** One bounded transcript body, before the images are attached. */
export interface BoundedTranscript {
  /** Captured messages, oldest first. */
  readonly text: string
  /** Captured messages the budget left out; 0 when everything fit. */
  readonly omittedMessages: number
}

/** One bounded transcript, ready to be quoted to an advisor. */
export interface AdvisorTranscript extends BoundedTranscript {
  /**
   * Images the user attached or a tool result produced, in Session order,
   * newest last.
   *
   * They are references, not bytes: the request carries them as `image` blocks
   * and the adapter resolves the bytes. At most the newest
   * {@link MAX_FORWARDED_IMAGES} distinct images within
   * {@link MAX_FORWARDED_IMAGE_BYTES} are listed; every other image block keeps
   * a placeholder in the text saying it was not forwarded. An offloaded image
   * keeps its placeholder but not its bytes, because its bytes are no longer
   * routed to a provider.
   */
  readonly images: readonly ImageAttachmentRef[]
}

/**
 * Read one Session's derived history and capture it for an advisor.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @param options - the character budget for the captured transcript.
 * @returns the bounded transcript and how many messages it left out.
 */
export function captureTranscript(
  messages: readonly Message[],
  options: CaptureOptions,
): AdvisorTranscript {
  const ledger = buildImageLedger(messages)
  const entries = captureMessagesWithLedger(messages, ledger)
  return {
    ...serializeCaptured(entries, options.maxChars),
    images: ledger.images,
  }
}

/**
 * Every image the user attached or a tool result produced that a request may
 * still carry.
 *
 * User-role messages from the user and tool-role results are read: a screenshot
 * the main Agent captured is evidence the advisor is asked to check, not the
 * assistant's own output. The newest distinct images win, bounded by
 * {@link MAX_FORWARDED_IMAGES} and {@link MAX_FORWARDED_IMAGE_BYTES}; an
 * offloaded image keeps its place in the text but not its bytes, so it is not
 * returned here.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @returns the image references, in Session order, newest last.
 */
export function captureImages(messages: readonly Message[]): ImageAttachmentRef[] {
  return buildImageLedger(messages).images.slice()
}

/**
 * Capture the messages an advisor may see, skipping everything else.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @returns one rendered entry per captured message, in Session order.
 */
export function captureMessages(messages: readonly Message[]): CapturedMessage[] {
  return captureMessagesWithLedger(messages, buildImageLedger(messages))
}

/** Capture one Session against the image ledger that numbers its placeholders. */
function captureMessagesWithLedger(messages: readonly Message[], ledger: ImageLedger): CapturedMessage[] {
  const captured: CapturedMessage[] = []
  for (const message of messages) {
    const entry = message.role === 'user'
      ? userEntry(message, ledger)
      : message.role === 'assistant'
        ? assistantEntry(message, ledger)
        : message.role === 'tool'
          ? toolEntry(message, ledger)
          : undefined
    if (entry !== undefined) captured.push(entry)
  }
  return captured
}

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
export function serializeCaptured(
  entries: readonly CapturedMessage[],
  maxChars: number,
): BoundedTranscript {
  if (entries.length === 0) return { text: '', omittedMessages: 0 }
  const rendered = entries.map(entry => entry.text)
  if (maxChars <= 0) return { text: rendered.join('\n\n'), omittedMessages: 0 }
  if (rendered.reduce((sum, text) => sum + text.length + 2, 0) <= maxChars) {
    return { text: rendered.join('\n\n'), omittedMessages: 0 }
  }
  const headIndex = entries.findIndex(entry => entry.role === 'user')
  const head = headIndex === -1 ? undefined : cut(rendered[headIndex] as string, Math.floor(maxChars / 2))
  let remaining = maxChars - (head === undefined ? 0 : head.length + 2)
  const tail: string[] = []
  let used = 0
  for (let index = entries.length - 1; index > headIndex; index -= 1) {
    const text = rendered[index] as string
    const cost = text.length + 2
    if (used + cost > remaining) {
      if (tail.length === 0 && remaining > 2) tail.unshift(cut(text, remaining - 2))
      break
    }
    used += cost
    tail.unshift(text)
  }
  const tailStart = entries.length - tail.length
  const omitted = headIndex === -1 ? tailStart : tailStart - headIndex - 1
  const parts = [head, omitted > 0 ? omittedMarker(omitted) : undefined, ...tail]
  return {
    text: parts.filter((part): part is string => part !== undefined).join('\n\n'),
    omittedMessages: omitted,
  }
}

/**
 * The marker one bounded transcript writes where messages were left out.
 * @param count - how many captured messages the budget dropped.
 * @returns the model-facing marker line.
 */
export function omittedMarker(count: number): string {
  return `[${count} earlier messages omitted]`
}

/** The text blocks of one message, joined; used only for the review-injection check. */
function textOf(blocks: readonly ContentBlock[]): string {
  return blocks
    .flatMap(block => block.type === 'text' ? [block.text] : [])
    .join('\n')
    .trim()
}

/** One image block's place in the capture: forwarded with an index, or why not. */
interface ImagePlacement {
  /** 1-based index among the forwarded images, when this occurrence is sent. */
  readonly index?: number | undefined
  /** Why this occurrence is not one of the forwarded `image` blocks. */
  readonly reason?: 'offloaded' | 'duplicate' | 'budget' | undefined
}

/** What one capture knows about the Session's images. */
interface ImageLedger {
  /** Forwarded images, in Session order, newest last. */
  readonly images: readonly ImageAttachmentRef[]
  /** The transcript placeholder for one image block. */
  placeholder(block: ImageBlock, role: CapturedRole): string
}

/** Message roles whose blocks the capture renders. */
type CapturedRole = 'user' | 'assistant' | 'tool'

/** One image occurrence found while scanning the Session. */
interface ImageOccurrence {
  readonly block: ImageBlock
  readonly attachment: ImageAttachmentRef
}

/** Whether a user-role message is the user's own words (the only user messages captured). */
function isOwnUserMessage(message: UserMessage): boolean {
  if (message.source.kind !== 'user') return false
  return !textOf(message.content).startsWith(REVIEW_OPENING)
}

/**
 * Plan the image blocks of one Session: what is forwarded, what is deduplicated,
 * what the per-consultation limits leave out.
 *
 * The newest images win, because a screenshot a tool just captured is usually
 * what the question is about. A repeated reference to the same attachment is
 * forwarded once. Offloaded images keep a placeholder but never take budget.
 */
function buildImageLedger(messages: readonly Message[]): ImageLedger {
  const occurrences: ImageOccurrence[] = []
  for (const message of messages) {
    if (message.role === 'user') {
      if (!isOwnUserMessage(message)) continue
      for (const block of message.content) {
        if (block.type === 'image') occurrences.push({ block, attachment: block.attachment })
      }
    } else if (message.role === 'tool') {
      for (const block of message.content) {
        if (block.type === 'image') occurrences.push({ block, attachment: block.attachment })
      }
    }
  }
  const placement = new Map<ImageBlock, ImagePlacement>()
  const seen = new Set<string>()
  const kept: ImageOccurrence[] = []
  let bytes = 0
  let budgetOmitted = 0
  for (let position = occurrences.length - 1; position >= 0; position -= 1) {
    const occurrence = occurrences[position] as ImageOccurrence
    const { block, attachment } = occurrence
    if (block.offloaded === true) {
      placement.set(block, { reason: 'offloaded' })
      continue
    }
    const id = String(attachment.attachmentId)
    if (seen.has(id)) {
      placement.set(block, { reason: 'duplicate' })
      continue
    }
    seen.add(id)
    const fitsCount = kept.length < MAX_FORWARDED_IMAGES
    // The newest image is always forwarded, even if it alone exceeds the byte
    // ceiling: a consultation with no image is the failure this fix removes.
    const fitsBytes = kept.length === 0 || bytes + attachment.bytes <= MAX_FORWARDED_IMAGE_BYTES
    if (fitsCount && fitsBytes) {
      kept.push(occurrence)
      bytes += attachment.bytes
    } else {
      budgetOmitted += 1
      placement.set(block, { reason: 'budget' })
    }
  }
  kept.reverse()
  const images: ImageAttachmentRef[] = []
  const indexById = new Map<string, number>()
  for (let index = 0; index < kept.length; index += 1) {
    const occurrence = kept[index] as ImageOccurrence
    images.push(occurrence.attachment)
    placement.set(occurrence.block, { index: index + 1 })
    indexById.set(String(occurrence.attachment.attachmentId), index + 1)
  }
  return {
    images,
    placeholder(block, role) {
      const details = describeImage(block.attachment)
      const found = placement.get(block)
      if (found?.index !== undefined) return `[image #${found.index}: ${details}]`
      if (found?.reason === 'duplicate') {
        const index = indexById.get(String(block.attachment.attachmentId))
        return index === undefined
          ? `[image: ${details} — not forwarded: image budget (${budgetOmitted} image(s) not sent)]`
          : `[image: ${details} (same as image #${index})]`
      }
      if (found?.reason === 'budget' || found?.reason === 'offloaded') {
        const why = found.reason === 'offloaded' ? 'offloaded' : `image budget (${budgetOmitted} image(s) not sent)`
        return `[image: ${details} — not forwarded: ${why}]`
      }
      if (role === 'assistant') return `[image: ${details} — not forwarded: assistant output]`
      return `[image: ${details} — not forwarded]`
    },
  }
}

/**
 * Serialize one message's content blocks, keeping every non-text block visible.
 *
 * Text is text; an image becomes a numbered placeholder the ledger defines; a
 * file becomes its metadata only (never its bytes); an unknown block type
 * leaves an `<unsupported-block>` marker so the advisor knows something was
 * there instead of assuming it was absent. Reasoning stays home.
 */
function blocksToText(
  blocks: readonly ContentBlock[],
  ledger: ImageLedger,
  role: CapturedRole,
  textBudget = Number.POSITIVE_INFINITY,
): string {
  const parts: string[] = []
  let remaining = textBudget
  let truncated = false
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text === '') continue
      if (remaining <= 0) {
        truncated = true
      } else if (block.text.length <= remaining) {
        parts.push(block.text)
        remaining -= block.text.length
      } else {
        parts.push(block.text.slice(0, remaining))
        remaining = 0
        truncated = true
      }
    } else if (block.type === 'image') {
      parts.push(ledger.placeholder(block, role))
    } else if (block.type === 'file') {
      parts.push(fileMarker(block.attachment))
    } else if (block.type === 'reasoning') {
      // The advisor is not given the agent's private reasoning, by design.
      continue
    } else if (block.type === 'tool-call' && role === 'assistant') {
      // Rendered as <tool_call> by assistantEntry, in its own position.
      continue
    } else {
      parts.push(`<unsupported-block type="${escapeAttribute(String(block.type))}"/>`)
    }
  }
  // Placeholders are not text and do not consume the budget: a long JSON body
  // can be cut without hiding the image the tool result carried.
  if (truncated) parts.push('…[result truncated]')
  return parts.join('\n').trim()
}

/** One image's human-readable metadata, for its transcript placeholder. */
function describeImage(attachment: ImageAttachmentRef): string {
  const parts: string[] = []
  const name = attachment.name?.trim() ?? ''
  if (name !== '') parts.push(`"${escapeAttribute(name)}"`)
  parts.push(attachment.mediaType, `${attachment.width}×${attachment.height}`, `${attachment.bytes} B`)
  return parts.join(', ')
}

/** One file block's metadata; the bytes stay in the attachment store. */
function fileMarker(attachment: FileAttachmentRef): string {
  return `<file name="${escapeAttribute(attachment.name)}" bytes="${attachment.bytes}"/>`
}

/** Capture the user's own words; injected producer text is not the task. */
function userEntry(message: UserMessage, ledger: ImageLedger): CapturedMessage | undefined {
  const source = message.source.kind
  if (FOREIGN_USER_SOURCES.includes(source)) return undefined
  // Every other producer's kind falls through: only the user kind is the user.
  if (source !== 'user') return undefined
  if (!isOwnUserMessage(message)) return undefined
  const text = blocksToText(message.content, ledger, 'user')
  if (text === '') return undefined
  return { role: 'user', text: `<user>\n${escapeClosingTags(text)}\n</user>` }
}

/** Capture the main Agent's text and the calls it made; its reasoning stays home. */
function assistantEntry(message: AssistantMessage, ledger: ImageLedger): CapturedMessage | undefined {
  const parts: string[] = []
  const text = blocksToText(message.content, ledger, 'assistant')
  if (text !== '') parts.push(escapeClosingTags(text))
  for (const block of message.content) {
    if (block.type !== 'tool-call') continue
    const argumentsText = block.arguments.length > MAX_TOOL_ARGUMENT_CHARS
      ? `${block.arguments.slice(0, MAX_TOOL_ARGUMENT_CHARS)}…[arguments truncated]`
      : block.arguments
    parts.push(`<tool_call name="${escapeAttribute(block.name)}">\n${escapeClosingTags(argumentsText)}\n</tool_call>`)
  }
  if (parts.length === 0) return undefined
  return { role: 'assistant', text: `<assistant>\n${parts.join('\n')}\n</assistant>` }
}

/** Capture what one call returned; a failure is part of the evidence. */
function toolEntry(message: ToolResultMessage, ledger: ImageLedger): CapturedMessage | undefined {
  const body = blocksToText(message.content, ledger, 'tool', MAX_TOOL_RESULT_CHARS)
  const error = message.isError === true ? ' error="true"' : ''
  return { role: 'tool', text: `<tool_result${error}>\n${escapeClosingTags(body === '' ? '(no output)' : body)}\n</tool_result>` }
}

/** Escape every closing wrapper tag inside quoted content. */
function escapeClosingTags(text: string): string {
  return text.replace(WRAPPER_CLOSING_TAG, match => match.replace('</', '&lt;/'))
}

/** Escape one attribute value: quotes would end the attribute, newlines would end the line. */
function escapeAttribute(value: string): string {
  return value.replace(/"/gu, '&quot;').replace(/\s+/gu, ' ').trim()
}

/** Cut one entry to a budget, marking the cut so the advisor knows text is missing. */
function cut(text: string, limit: number): string {
  if (text.length <= limit) return text
  if (limit <= 1) return '…'
  return `${text.slice(0, limit - 1)}…`
}
