/** The advisor runtime: kind resolution, one isolated model call, and every settlement. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from './fixtures/agent-loop-testkit.ts'
import { createToolResultMessage, createUserMessage, LlmAdapter, ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, ModelModality, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createAdvisorRuntime } from '../src/advisor/runtime.ts'
import type { AdvisorConfig } from '../src/advisor/runtime.ts'
import type { AdvisorEntry, AdvisorKind } from '../src/types.ts'
import { ADVISOR_KINDS, ADVISOR_TIMEOUT_MS } from '../src/advisor/kinds.ts'
import type { AdvisorRuntime, ConsultationRequest } from '../src/advisor/types.ts'
import { MockAdapter, textResponse } from './fixtures/mock-adapter.ts'

const contexts: Context[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
})

/** One configured kind route on the scripted adapter. */
function entry(overrides: Partial<AdvisorEntry> = {}): AdvisorEntry {
  return {
    provider: 'mock',
    model: 'advisor-model',
    thinkingEffort: '',
    enabled: true,
    ...overrides,
  }
}

/** A model route that never answers until its request is aborted. */
class StallingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    await new Promise<void>(resolve => {
      if (options.signal?.aborted === true) {
        resolve()
        return
      }
      options.signal?.addEventListener('abort', () => resolve(), { once: true })
    })
  }
}

/** A response that carries text and then ends for the given reason. */
function response(text: string, reason: StreamChunk & { type: 'finish' }): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 12, outputTokens: 5 } },
    reason,
  ]
}

interface Harness {
  readonly ctx: Context
  readonly agent: Agent
  readonly adapter: MockAdapter
  readonly stall: StallingAdapter
  readonly runtime: AdvisorRuntime
  readonly advisors: Partial<Record<AdvisorKind, AdvisorEntry>>
}

/** Mount the runtime over a real Agent, with the scripted adapter as its model route. */
async function setup(options: {
  advisors?: Partial<Record<AdvisorKind, AdvisorEntry>>
  script?: ConstructorParameters<typeof MockAdapter>[0]
  modalities?: readonly ModelModality[]
} = {}): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop)
  const adapter = new MockAdapter(
    options.script ?? [],
    { efforts: [{ id: ReasoningEffortId('high'), name: 'High' }] },
    options.modalities,
  )
  ctx.llm.registerAdapter(['mock'], adapter)
  const stall = new StallingAdapter()
  ctx.llm.registerAdapter(['stall'], stall)
  const handle = await ctx.agents.create({
    sessionId: SessionId('s1'),
    agentOptions: { provider: 'mock', model: 'captain-model' },
  })
  const advisors = options.advisors ?? { 'general-text': entry() }
  const config: AdvisorConfig = {
    advisors: { get: () => advisors },
  }
  return {
    ctx, agent: handle.agent, adapter, stall, runtime: createAdvisorRuntime(ctx, config), advisors,
  }
}

/** One request the runtime settles, defaulted to the general-text advisor kind. */
function request(h: Harness, overrides: Partial<ConsultationRequest> = {}): ConsultationRequest {
  return {
    agent: h.agent,
    question: 'Is the fix complete?',
    kind: 'general-text',
    signal: new AbortController().signal,
    ...overrides,
  }
}

/** Run one real turn, so the Session carries the user's own message. */
async function userTurn(h: Harness, text: string): Promise<void> {
  h.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await h.agent.whenIdle()
}

/** The text blocks of one request message. */
function messageText(message: GenerateOptions['messages'][number]): string {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

describe('kind resolution', () => {
  it('resolves a configured kind to its plugin spec and route', async () => {
    const h = await setup()
    expect(h.runtime.enabledKinds()).toEqual(ADVISOR_KINDS)
    expect(h.runtime.resolve('general-text')).toEqual({ spec: ADVISOR_KINDS[0], entry: h.advisors['general-text'] })
    expect(h.runtime.resolve('missing' as AdvisorKind)).toBeUndefined()
  })

  it.each([
    {},
    { 'general-text': entry({ enabled: false }) },
    { 'general-text': entry({ provider: '  ' }) },
    { 'general-text': entry({ model: '' }) },
  ])('does not route unconfigured, disabled, or incomplete kinds: %j', async advisors => {
    const h = await setup({ advisors })
    expect(h.runtime.enabledKinds()).toEqual([])
    expect(h.runtime.resolve('general-text')).toBeUndefined()
    expect((await h.runtime.consult(request(h))).outcome).toBe('unavailable')
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('derives isEnabled from the enabled kinds alone, never from a deployment-wide switch', async () => {
    const h = await setup({ script: [textResponse('Advice'), textResponse('More advice')] })
    expect(h.runtime.isEnabled()).toBe(true)
    expect(h.runtime.enabledKinds()).toHaveLength(1)
    expect((await h.runtime.consult(request(h))).outcome).toBe('ok')

    // Every kind disabled: the capability itself is off, so a consultation is
    // refused before it reaches a model.
    h.advisors['general-text'] = entry({ enabled: false })
    expect(h.runtime.isEnabled()).toBe(false)
    expect(h.runtime.enabledKinds()).toHaveLength(0)
    expect((await h.runtime.consult(request(h))).outcome).toBe('unavailable')

    // One kind switched back on is the whole switch: isEnabled follows it live.
    h.advisors['general-text'] = entry()
    expect(h.runtime.isEnabled()).toBe(true)
    expect(h.runtime.enabledKinds()).toHaveLength(1)
    expect((await h.runtime.consult(request(h))).outcome).toBe('ok')
    expect(h.adapter.requests).toHaveLength(2)

    // A disabled entry with a complete route still counts as off, and an enabled
    // entry with an incomplete route counts as off too: both mean "no advisor".
    h.advisors['general-text'] = entry({ enabled: false, provider: 'mock', model: 'advisor-model' })
    expect(h.runtime.isEnabled()).toBe(false)
    h.advisors['general-text'] = entry({ model: '  ' })
    expect(h.runtime.isEnabled()).toBe(false)
    expect((await h.runtime.consult(request(h))).outcome).toBe('unavailable')
    expect(h.adapter.requests).toHaveLength(2)
  })

  it('treats a config without an advisors record as no advisor instead of throwing', async () => {
    const h = await setup()
    const bare = createAdvisorRuntime(h.ctx, {} as unknown as AdvisorConfig)
    expect(bare.isEnabled()).toBe(false)
    expect(bare.enabledKinds()).toEqual([])
    expect(bare.resolve('general-text')).toBeUndefined()
  })
})

describe('consult', () => {
  it('answers through the kind route with no tools and no Session entry', async () => {
    const h = await setup({ script: [textResponse('captain reply'), textResponse('The fix is complete; the tests prove it.')] })
    await userTurn(h, 'Fix the login flow and prove it.')
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('ok')
    expect(settled.advice).toBe('The fix is complete; the tests prove it.')
    expect(settled.memberId).toBe('general-text')
    expect(settled.memberName).toBe(ADVISOR_KINDS[0]?.label)
    expect(settled.note).toContain('weigh its advice')
    expect(settled.usage).toEqual({ inputTokens: 10, outputTokens: 'The fix is complete; the tests prove it.'.length })
    expect(settled.durationMs).toBeGreaterThanOrEqual(0)

    const options = h.adapter.requests[1] as GenerateOptions
    expect(options.provider).toBe('mock')
    // The kind's own route, never the main Agent's model.
    expect(options.model).toBe('advisor-model')
    expect(options.purpose).toBe('advisor')
    expect(options.tools).toBeUndefined()
    expect(options.toolHistory).toBeUndefined()
    expect(options.system).toBe(ADVISOR_KINDS[0]?.prompt)
    expect(options.maxTokens).toBe(ADVISOR_KINDS[0]?.budgets.maxOutputTokens)
    expect(options).not.toHaveProperty('reasoningEffort')
    const content = messageText(options.messages[0] as GenerateOptions['messages'][number])
    expect(content).toContain('Fix the login flow and prove it.')
    expect(content).toContain('Is the fix complete?')
    expect(h.agent.session.deriveMessages().filter(message => message.role === 'assistant')).toHaveLength(1)
  })

  it('reports a truncated answer as truncated, keeping the text it received', async () => {
    const h = await setup({ script: [response('Half an answer', { type: 'finish', reason: { kind: 'max-tokens' } })] })
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('truncated')
    expect(settled.advice).toBe('Half an answer')
    expect(settled.note).toContain('output limit')
  })

  it('treats the review no-concerns marker as nothing to add, not as advice', async () => {
    const h = await setup({ script: [textResponse('NO_CONCERNS')] })
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('no-concerns')
    expect(settled.advice).toBeUndefined()
    expect(settled.note).toContain('nothing to add')
  })

  it('settles a provider failure as unavailable instead of throwing', async () => {
    const h = await setup({
      script: [[{ type: 'finish', reason: { kind: 'error', failure: { code: 'PROVIDER_ERROR', message: 'boom' } } }]],
    })
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('unavailable')
    expect(settled.note).toContain('failed before it produced an answer')
  })

  it('settles a missing provider route as unavailable instead of throwing', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ provider: 'missing-provider' }) } })
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('unavailable')
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('settles a provider context overflow as context-overflow', async () => {
    const h = await setup({
      script: [[{
        type: 'finish',
        reason: {
          kind: 'error',
          failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'maximum context length exceeded' },
        },
      }]],
    })
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('context-overflow')
    expect(settled.note).toContain('input budget')
  })

  it('refuses a budget too small to carry even the question, before spending a model call', async () => {
    const h = await setup()
    const settled = await h.runtime.consult(request(h, { question: 'x'.repeat(ADVISOR_KINDS[0]!.budgets.maxContextChars) }))
    expect(settled.outcome).toBe('context-overflow')
    expect(settled.note).toContain('context budget')
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('settles a stalled call as timed-out and releases the caller', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ provider: 'stall' }) } })
    vi.useFakeTimers()
    const pending = h.runtime.consult(request(h))
    await vi.advanceTimersByTimeAsync(ADVISOR_TIMEOUT_MS - 1)
    expect(h.stall.requests[0]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const settled = await pending
    expect(settled.outcome).toBe('timed-out')
    expect(settled.note).toContain('time limit')
    expect(h.stall.requests[0]?.signal?.aborted).toBe(true)
    expect(settled.durationMs).toBe(ADVISOR_KINDS[0]?.budgets.timeoutMs)
  })

  it('settles an already-cancelled turn without calling the model', async () => {
    const h = await setup()
    const controller = new AbortController()
    controller.abort()
    const settled = await h.runtime.consult(request(h, { signal: controller.signal }))
    expect(settled.outcome).toBe('cancelled')
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('settles a cancellation that arrives mid-call as cancelled', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ provider: 'stall' }) } })
    const controller = new AbortController()
    const pending = h.runtime.consult(request(h, { signal: controller.signal }))
    await new Promise(resolve => setTimeout(resolve, 10))
    controller.abort()
    const settled = await pending
    expect(settled.outcome).toBe('cancelled')
    expect(settled.note).toContain('cancelled')
  })

  it('refuses a kind with no model route without calling the model', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ model: '' }) } })
    const settled = await h.runtime.consult(request(h))
    expect(settled.outcome).toBe('unavailable')
    expect(settled.note).toContain('no model route')
    expect(h.adapter.requests).toHaveLength(0)
  })
})
describe('registry-owned request settings', () => {
  it('maps configured thinkingEffort to the host reasoningEffort API', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ thinkingEffort: 'high' }) }, script: [textResponse('Advice')] })
    await h.runtime.consult(request(h))
    expect(h.adapter.requests[0]?.reasoningEffort).toBe('high')
    expect(h.adapter.requests[0]).not.toHaveProperty('thinkingEffort')
  })

  it('bounds captured content by the registry context budget', async () => {
    const h = await setup({ script: [textResponse('done'), textResponse('Advice')] })
    await userTurn(h, 'x'.repeat(ADVISOR_KINDS[0]!.budgets.maxContextChars * 2))
    await h.runtime.consult(request(h))
    const content = messageText(h.adapter.requests[1]!.messages[0]!)
    expect(content.length).toBeLessThanOrEqual(ADVISOR_KINDS[0]!.budgets.maxContextChars)
    expect(content).toContain('…')
  })
})

describe('advisor image input', () => {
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

  /** One user message carrying text and an image, as a real attachment does. */
  function withImage(ref: ImageAttachmentRef) {
    return createUserMessage({
      content: [
        { type: 'text', text: 'What is wrong with this screenshot?' },
        { type: 'image', attachment: ref },
      ],
      source: { kind: 'user' },
    })
  }

  it('sends the image when the configured route accepts images', async () => {
    const ref = imageRef('shot.png')
    const h = await setup({ script: [textResponse('agent turn'), textResponse('The button is clipped.')], modalities: ['text', 'image'] })
    h.agent.followup(withImage(ref))
    await h.agent.whenIdle()

    const result = await h.runtime.consult(request(h))
    expect(result.outcome).toBe('ok')
    const sent = h.adapter.requests.at(-1)?.messages.at(-1)
    expect(sent?.content).toEqual([
      expect.objectContaining({ type: 'text', text: expect.stringContaining('1 image(s) from the user or a tool result') }),
      { type: 'image', attachment: ref },
    ])
  }, 20000)

  it('sends the image a tool result carried, with its placeholder in the transcript', async () => {
    const ref = imageRef('tool-shot.png')
    const h = await setup({ script: [textResponse('agent turn'), textResponse('The layout is clipped.')], modalities: ['text', 'image'] })
    h.agent.followup(createUserMessage({
      content: [{ type: 'text', text: 'Check the screenshot.' }],
      source: { kind: 'user' },
    }))
    await h.agent.whenIdle()
    h.agent.session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: ToolCallId('screenshot-call'),
        content: [
          { type: 'image', attachment: ref },
          { type: 'text', text: '{"imageDelivery":"attachment"}' },
        ],
        isError: false,
      }),
    }, { surfaceOp: 'append' })

    const result = await h.runtime.consult(request(h))
    expect(result.outcome).toBe('ok')
    const sent = h.adapter.requests.at(-1)?.messages.at(-1)
    const text = sent?.content[0]
    expect(text).toEqual(expect.objectContaining({
      type: 'text',
      text: expect.stringContaining('[image #1: "tool-shot.png"'),
    }))
    expect(sent?.content).toContainEqual({ type: 'image', attachment: ref })
  }, 20000)

  it('drops the image and says so when the route declares text only', async () => {
    const ref = imageRef('shot.png')
    const h = await setup({ script: [textResponse('agent turn'), textResponse('I cannot see images.')], modalities: ['text'] })
    h.agent.followup(withImage(ref))
    await h.agent.whenIdle()

    const result = await h.runtime.consult(request(h))
    expect(result.outcome).toBe('ok')
    const sent = h.adapter.requests.at(-1)?.messages.at(-1)
    expect(sent?.content).toEqual([
      expect.objectContaining({
        type: 'text',
        text: expect.stringContaining('1 further image(s) could not be sent'),
      }),
    ])
  }, 20000)

  it('treats an undeclared route as text only rather than sending blindly', async () => {
    const ref = imageRef('shot.png')
    const h = await setup({ script: [textResponse('agent turn'), textResponse('I cannot see images.')] })
    h.agent.followup(withImage(ref))
    await h.agent.whenIdle()

    const result = await h.runtime.consult(request(h))
    expect(result.outcome).toBe('ok')
    const sent = h.adapter.requests.at(-1)?.messages.at(-1)
    expect(sent?.content.some(block => block.type === 'image')).toBe(false)
  }, 20000)

  it('carries no image line at all when the Session had no images', async () => {
    const h = await setup({ script: [textResponse('agent turn'), textResponse('Looks fine.')], modalities: ['text', 'image'] })
    h.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'no pictures here' }], source: { kind: 'user' } }))
    await h.agent.whenIdle()

    await h.runtime.consult(request(h))
    const sent = h.adapter.requests.at(-1)?.messages.at(-1)
    expect(sent?.content).toEqual([expect.objectContaining({ type: 'text', text: expect.not.stringContaining('image(s)') })])
  }, 20000)
})
