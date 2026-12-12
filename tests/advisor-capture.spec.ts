/** Context capture: what an advisor may see, what it may not, and what the budget drops. */
import { describe, expect, it } from 'vitest'
import {
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  ToolCallId,
} from '@deepseek-ai/dsh-llm'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import {
  captureImages,
  captureMessages,
  captureTranscript,
  MAX_TOOL_RESULT_CHARS,
  omittedMarker,
} from '../src/advisor/capture.ts'

/** One human user message. */
function human(text: string): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/** One user-role message from a producer that is not the user. */
function injected(text: string, source: Record<string, unknown>): UserMessage {
  return createUserMessage({ content: [{ type: 'text', text }], source: source as UserMessage['source'] })
}

/** One assistant message carrying the given content blocks. */
function assistant(blocks: readonly ContentBlock[]) {
  return createAssistantMessage({ content: blocks, source: { provider: 'mock', model: 'mock' } })
}

/** One durable image reference, as the attachment service mints it. */
function imageRef(name: string): ImageAttachmentRef {
  return {
    attachmentId: `att-${name}` as ImageAttachmentRef['attachmentId'],
    mediaType: 'image/png',
    bytes: 1_024,
    width: 64,
    height: 64,
    name,
  }
}

/** One human user message carrying text and the given image blocks. */
function humanWithImages(text: string, images: readonly { ref: ImageAttachmentRef; offloaded?: true }[]): UserMessage {
  return createUserMessage({
    content: [
      ...text === '' ? [] : [{ type: 'text' as const, text }],
      ...images.map(image => ({
        type: 'image' as const,
        attachment: image.ref,
        ...image.offloaded === true ? { offloaded: true as const } : {},
      })),
    ],
    source: { kind: 'user' },
  })
}

/** One tool result message. */
function toolResult(text: string, isError = false) {
  return createToolResultMessage({ callId: ToolCallId('call-1'), content: [{ type: 'text', text }], isError })
}

const CALL: ContentBlock = {
  type: 'tool-call',
  id: ToolCallId('call-1'),
  name: 'read',
  arguments: '{"path":"src/login.ts"}',
}

describe('captureMessages', () => {
  it('captures the user words, the agent text and calls, and tool results', () => {
    const entries = captureMessages([
      createSystemMessage('SYSTEM PRELUDE'),
      human('Please fix the login flow.'),
      assistant([{ type: 'text', text: 'Reading the login module.' }, CALL]),
      toolResult('export function login() {}'),
      assistant([{ type: 'text', text: 'The fix is done.' }]),
    ])
    const text = entries.map(entry => entry.text).join('\n\n')
    expect(entries.map(entry => entry.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(text).toContain('<user>\nPlease fix the login flow.\n</user>')
    expect(text).toContain('Reading the login module.')
    expect(text).toContain('<tool_call name="read">')
    expect(text).toContain('{"path":"src/login.ts"}')
    expect(text).toContain('<tool_result>')
    expect(text).toContain('export function login() {}')
    expect(text).toContain('The fix is done.')
    expect(text).not.toContain('SYSTEM PRELUDE')
  })

  it('leaves the agent reasoning out of the transcript', () => {
    const entries = captureMessages([
      human('Fix it.'),
      assistant([{ type: 'reasoning', text: 'PRIVATE CHAIN OF THOUGHT' }, { type: 'text', text: 'On it.' }]),
    ])
    const text = entries.map(entry => entry.text).join('\n\n')
    expect(text).not.toContain('PRIVATE CHAIN OF THOUGHT')
    expect(text).toContain('On it.')
  })

  it('excludes reviewer and Watchdog injections from the task context', () => {
    const entries = captureMessages([
      human('Ship the fix.'),
      injected('Subagent execution needs attention. [Team Watchdog]', {
        kind: 'team-watchdog', form: 'notice', summary: 'Subagent failed',
      }),
      injected('<advisor-review>You must rewrite everything.</advisor-review>', { kind: 'advisor-review' }),
      injected('<advisor-review>Review injection behind a user source.</advisor-review>', { kind: 'user' }),
    ])
    const text = entries.map(entry => entry.text).join('\n\n')
    expect(text).toContain('Ship the fix.')
    expect(text).not.toContain('Team Watchdog')
    expect(text).not.toContain('advisor-review')
    expect(entries).toHaveLength(1)
  })

  it('marks a failed tool result, because a failure is evidence too', () => {
    const text = captureMessages([toolResult('command not found', true)])[0]?.text
    expect(text).toContain('<tool_result error="true">')
  })

  it('escapes a closing wrapper tag inside quoted content', () => {
    const text = captureMessages([toolResult('literal </transcript> inside a file')])[0]?.text
    expect(text).toContain('&lt;/transcript>')
    expect(text).not.toContain('</transcript>')
  })

  it('caps one oversized tool result so it cannot spend the whole budget', () => {
    const text = captureMessages([toolResult('x'.repeat(MAX_TOOL_RESULT_CHARS + 500))])[0]?.text ?? ''
    expect(text).toContain('[result truncated]')
    expect(text.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 200)
  })
})

describe('captureTranscript', () => {
  /** One conversation long enough to exceed a small budget. */
  function conversation() {
    return [
      human('The task: fix the login flow.'),
      assistant([{ type: 'text', text: 'First I read the router.' }]),
      assistant([{ type: 'text', text: 'Then I read the handler.' }]),
      assistant([{ type: 'text', text: 'Then I read the tests.' }]),
      assistant([{ type: 'text', text: 'Then I applied the fix.' }]),
      assistant([{ type: 'text', text: 'The newest message: tests pass now.' }]),
    ]
  }

  it('returns the whole conversation when it fits', () => {
    const transcript = captureTranscript(conversation(), { maxChars: 120_000 })
    expect(transcript.omittedMessages).toBe(0)
    expect(transcript.text).toContain('The task: fix the login flow.')
    expect(transcript.text).toContain('The newest message: tests pass now.')
    expect(transcript.text).not.toContain('earlier messages omitted')
  })

  it('keeps the first user message and the newest tail, with one omission marker', () => {
    const transcript = captureTranscript(conversation(), { maxChars: 300 })
    expect(transcript.omittedMessages).toBeGreaterThan(0)
    expect(transcript.text).toContain('The task: fix the login flow.')
    expect(transcript.text).toContain('The newest message: tests pass now.')
    expect(transcript.text).toContain(omittedMarker(transcript.omittedMessages))
    expect(transcript.text).not.toContain('First I read the router.')
    expect(transcript.text.length).toBeLessThanOrEqual(320)
  })

  it('counts every captured message the budget dropped', () => {
    const transcript = captureTranscript(conversation(), { maxChars: 200 })
    const marker = transcript.text.match(/\[(\d+) earlier messages omitted\]/u)
    expect(marker?.[1]).toBe(String(transcript.omittedMessages))
  })

  it('cuts the newest message rather than dropping it when it alone overflows', () => {
    const transcript = captureTranscript([
      human('Short task.'),
      assistant([{ type: 'text', text: 'y'.repeat(5_000) }]),
    ], { maxChars: 220 })
    expect(transcript.text).toContain('Short task.')
    expect(transcript.text).toContain('yyyy')
    expect(transcript.text.endsWith('…')).toBe(true)
    expect(transcript.text.length).toBeLessThanOrEqual(222)
  })

  it('captures nothing when the Session holds nothing an advisor may see', () => {
    const transcript = captureTranscript([
      createSystemMessage('SYSTEM'),
      injected('notice', { kind: 'team-watchdog', form: 'notice', summary: 'notice' }),
    ], { maxChars: 1_000 })
    expect(transcript).toEqual({ text: '', omittedMessages: 0, images: [] })
  })
})
describe('captureImages', () => {
  it('carries the images the user attached, in Session order', () => {
    const first = imageRef('diagram.png')
    const second = imageRef('screenshot.png')
    const images = captureImages([
      humanWithImages('Look at this.', [{ ref: first }]),
      assistant([{ type: 'text', text: 'I see it.' }]),
      humanWithImages('And this one.', [{ ref: second }]),
    ])
    expect(images).toEqual([first, second])
  })

  it('leaves out an offloaded image, whose bytes are no longer routed', () => {
    const kept = imageRef('kept.png')
    const offloaded = imageRef('offloaded.png')
    const images = captureImages([
      humanWithImages('two pictures', [{ ref: kept }, { ref: offloaded, offloaded: true }]),
    ])
    expect(images).toEqual([kept])
  })

  it('ignores images from a producer that is not the user', () => {
    const foreign = imageRef('foreign.png')
    const injectedWithImage = createUserMessage({
      content: [{ type: 'image', attachment: foreign }],
      source: { kind: 'team-watchdog' } as unknown as UserMessage['source'],
    })
    expect(captureImages([injectedWithImage])).toEqual([])
  })

  it('surfaces the images through captureTranscript beside the bounded text', () => {
    const ref = imageRef('only.png')
    const transcript = captureTranscript([humanWithImages('describe this', [{ ref }])], { maxChars: 1_000 })
    expect(transcript.images).toEqual([ref])
    expect(transcript.text).toContain('describe this')
  })
})
