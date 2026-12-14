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
  MAX_FORWARDED_IMAGE_BYTES,
  MAX_FORWARDED_IMAGES,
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
function imageRef(name: string, bytes = 1_024): ImageAttachmentRef {
  return {
    attachmentId: `att-${name}` as ImageAttachmentRef['attachmentId'],
    mediaType: 'image/png',
    bytes,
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

/** One tool result message carrying an arbitrary block list. */
function toolResultBlocks(blocks: readonly ContentBlock[], isError = false) {
  return createToolResultMessage({ callId: ToolCallId('call-1'), content: blocks, isError })
}

/** One image block, as a tool result renders it. */
function imageBlock(ref: ImageAttachmentRef, offloaded?: true): ContentBlock {
  return { type: 'image', attachment: ref, ...offloaded === true ? { offloaded: true as const } : {} }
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

  it('leaves an unsupported-block placeholder instead of silently dropping an unknown block', () => {
    const unknown = { type: 'audio', data: 'AAAA' } as unknown as ContentBlock
    const text = captureMessages([toolResultBlocks([unknown, { type: 'text', text: 'after audio' }])])[0]?.text ?? ''
    expect(text).toContain('<unsupported-block type="audio"/>')
    expect(text).toContain('after audio')
  })

  it('serializes a file block as metadata only, never as its bytes', () => {
    const file: ContentBlock = {
      type: 'file',
      attachment: {
        attachmentId: 'att-file' as never,
        name: 'build.log',
        bytes: 4_096,
      },
    }
    const text = captureMessages([toolResultBlocks([file])])[0]?.text ?? ''
    expect(text).toContain('<file name="build.log" bytes="4096"/>')
  })

  it('keeps a tool result image visible as a numbered placeholder in the transcript text', () => {
    const ref = imageRef('screenshot.png')
    const text = captureMessages([
      toolResultBlocks([imageBlock(ref), { type: 'text', text: '{"ok":true}' }]),
    ])[0]?.text ?? ''
    expect(text).toContain('[image #1: "screenshot.png", image/png, 64×64, 1024 B]')
    expect(text).toContain('{"ok":true}')
  })

  it('marks an offloaded image as not forwarded in the placeholder rather than hiding it', () => {
    const ref = imageRef('old.png')
    const text = captureMessages([toolResultBlocks([imageBlock(ref, true)])])[0]?.text ?? ''
    expect(text).toContain('[image: "old.png", image/png, 64×64, 1024 B — not forwarded: offloaded]')
  })

  it('keeps the image placeholder when the result text alone is over the character cap', () => {
    const ref = imageRef('late-shot.png')
    const text = captureMessages([toolResultBlocks([
      { type: 'text', text: 'y'.repeat(MAX_TOOL_RESULT_CHARS + 500) },
      imageBlock(ref),
    ])])[0]?.text ?? ''
    expect(text).toContain('…[result truncated]')
    expect(text).toContain('[image #1: "late-shot.png", image/png, 64×64, 1024 B]')
    expect(text.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 300)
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

  it('carries the image a screenshot tool returned beside the tool text', () => {
    const shot = imageRef('browser-shot.png')
    const transcript = captureTranscript([
      human('Check the layout.'),
      assistant([CALL]),
      toolResultBlocks([imageBlock(shot), { type: 'text', text: '{"imageDelivery":"attachment"}' }]),
    ], { maxChars: 120_000 })
    expect(transcript.images).toEqual([shot])
    expect(transcript.text).toContain('[image #1: "browser-shot.png", image/png, 64×64, 1024 B]')
    expect(transcript.text).toContain('{"imageDelivery":"attachment"}')
  })

  it('forwards only the newest images within the limit and says how many were not sent', () => {
    const refs = Array.from({ length: MAX_FORWARDED_IMAGES + 2 }, (_, index) => imageRef(`shot-${index}.png`))
    const transcript = captureTranscript(
      refs.map(ref => toolResultBlocks([imageBlock(ref)])),
      { maxChars: 120_000 },
    )
    expect(transcript.images).toEqual(refs.slice(2))
    expect(transcript.text).toContain('[image: "shot-0.png", image/png, 64×64, 1024 B — not forwarded: image budget (2 image(s) not sent)]')
    expect(transcript.text).toContain(`[image #1: "shot-2.png"`)
  })

  it('forwards every image when the Session is just under both limits', () => {
    const refs = Array.from({ length: MAX_FORWARDED_IMAGES - 1 }, (_, index) => imageRef(`under-${index}.png`))
    const transcript = captureTranscript(
      refs.map(ref => toolResultBlocks([imageBlock(ref)])),
      { maxChars: 120_000 },
    )
    expect(transcript.images).toEqual(refs)
    expect(transcript.text).toContain(`[image #${MAX_FORWARDED_IMAGES - 1}: "under-${MAX_FORWARDED_IMAGES - 2}.png"`)
    expect(transcript.text).not.toContain('not forwarded')
  })

  it('forwards all images when their total bytes are just under the byte ceiling', () => {
    const half = Math.floor(MAX_FORWARDED_IMAGE_BYTES / 2) - 1
    const first = imageRef('half-a.png', half)
    const second = imageRef('half-b.png', half)
    const transcript = captureTranscript([
      toolResultBlocks([imageBlock(first)]),
      toolResultBlocks([imageBlock(second)]),
    ], { maxChars: 120_000 })
    expect(transcript.images).toEqual([first, second])
    expect(transcript.text).not.toContain('not forwarded')
  })

  it('forwards a repeated attachment once and points the later occurrence at its image', () => {
    const ref = imageRef('same.png')
    const transcript = captureTranscript([
      toolResultBlocks([imageBlock(ref)]),
      toolResultBlocks([imageBlock(ref)]),
    ], { maxChars: 120_000 })
    expect(transcript.images).toEqual([ref])
    expect(transcript.text).toContain('[image #1: "same.png"')
    expect(transcript.text).toContain('(same as image #1)')
  })

  it('caps the forwarded images by total bytes while keeping the newest one', () => {
    const older = imageRef('older.png', MAX_FORWARDED_IMAGE_BYTES - 1_024)
    const newest = imageRef('newest.png', MAX_FORWARDED_IMAGE_BYTES - 1_024)
    const transcript = captureTranscript([
      toolResultBlocks([imageBlock(older)]),
      toolResultBlocks([imageBlock(newest)]),
    ], { maxChars: 120_000 })
    expect(transcript.images).toEqual([newest])
    expect(transcript.text).toContain('[image: "older.png"')
    expect(transcript.text).toContain('not forwarded: image budget (1 image(s) not sent)')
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

  it('collects the images a tool result returned, in Session order', () => {
    const first = imageRef('first-shot.png')
    const second = imageRef('second-shot.png')
    const images = captureImages([
      toolResultBlocks([imageBlock(first), { type: 'text', text: '{"step":1}' }]),
      assistant([{ type: 'text', text: 'Looking closer.' }]),
      toolResultBlocks([imageBlock(second), { type: 'text', text: '{"step":2}' }]),
    ])
    expect(images).toEqual([first, second])
  })

  it('leaves out an offloaded image inside a tool result', () => {
    const kept = imageRef('kept-tool.png')
    const offloaded = imageRef('offloaded-tool.png')
    const images = captureImages([
      toolResultBlocks([imageBlock(kept), imageBlock(offloaded, true)]),
    ])
    expect(images).toEqual([kept])
  })
})
