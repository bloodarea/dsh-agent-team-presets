/** The `consult_advisor` tool: root-only registration, the runtime gate, and readable refusals. */
import { afterEach, describe, expect, it } from 'vitest'
import { executeTool } from './fixtures/execute-tool.ts'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from './fixtures/agent-loop-testkit.ts'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createAdvisorRuntime } from '../src/advisor/runtime.ts'
import { CONSULT_ADVISOR_TOOL, registerAdvisorTool, renderConsultation } from '../src/advisor/tool.ts'
import type { AdvisorEntry, AdvisorKind } from '../src/types.ts'
import { ADVISOR_KINDS } from '../src/advisor/kinds.ts'
import type { AdvisorRuntime } from '../src/advisor/types.ts'
import { MockAdapter, textResponse } from './fixtures/mock-adapter.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
})

/** One configured advisor kind route. */
function entry(overrides: Partial<AdvisorEntry> = {}): AdvisorEntry {
  return { provider: 'mock', model: 'advisor-model', thinkingEffort: '', enabled: true, ...overrides }
}

interface Harness {
  readonly ctx: Context
  readonly agent: Agent
  readonly adapter: MockAdapter
  readonly runtime: AdvisorRuntime
  readonly dispose: () => void
  readonly advisors: Partial<Record<AdvisorKind, AdvisorEntry>>
}

/** Mount the tool over a real Agent and the runtime it consults. */
async function setup(options: {
  advisors?: Partial<Record<AdvisorKind, AdvisorEntry>>
  script?: ConstructorParameters<typeof MockAdapter>[0]
  origin?: 'subagent'
  gate?: () => boolean
} = {}): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop)
  const adapter = new MockAdapter(options.script ?? [])
  ctx.llm.registerAdapter(['mock'], adapter)
  const handle = await ctx.agents.create({
    sessionId: SessionId(options.origin === 'subagent' ? 'child' : 's1'),
    ...options.origin === undefined ? {} : { meta: { origin: options.origin } },
    agentOptions: { provider: 'mock', model: 'captain-model' },
  })
  // The per-kind record is the only advisor switch: there is no deployment-wide gate.
  const advisors = options.advisors ?? { 'general-text': entry() }
  const runtime = createAdvisorRuntime(ctx, { advisors: { get: () => advisors } })
  const dispose = registerAdvisorTool(ctx, handle.agent, runtime, options.gate ?? (() => true))
  return { ctx, agent: handle.agent, adapter, runtime, dispose, advisors }
}

/** Dispatch one `consult_advisor` call through the real tool pipeline. */
async function call(h: Harness, args: object) {
  return await executeTool(h.ctx, {
    callId: ToolCallId('consult-call'),
    name: CONSULT_ADVISOR_TOOL,
    arguments: args,
    agent: h.agent,
    signal: new AbortController().signal,
  })
}

/** The concatenated model-facing text of one tool result. */
function resultText(result: { readonly content: readonly ContentBlock[] }): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
}

/**
 * The structured value one tool result carries.
 *
 * Read from `meta`, not by parsing the rendered text: the render is Markdown for
 * the model, and asserting on its prose would test the formatting instead of the
 * outcome. A result without `meta` is a tool that stopped declaring its
 * projector, which every case here depends on.
 */
function payload(result: { readonly meta?: unknown }): Record<string, unknown> {
  expect(result.meta).toBeTypeOf('object')
  return result.meta as Record<string, unknown>
}

describe('registration', () => {
  it('is offered to the Session root and removed by its disposer', async () => {
    const h = await setup()
    expect(h.ctx.tools.get(CONSULT_ADVISOR_TOOL, h.agent)).toBeDefined()
    h.dispose()
    expect(h.ctx.tools.get(CONSULT_ADVISOR_TOOL, h.agent)).toBeUndefined()
  })

  it('is never registered for a teammate Session', async () => {
    const h = await setup({ origin: 'subagent' })
    expect(h.ctx.tools.get(CONSULT_ADVISOR_TOOL, h.agent)).toBeUndefined()
  })
})

describe('consult_advisor', () => {
  it('answers with the advisor identity, advice, usage, and duration as JSON', async () => {
    const h = await setup({ script: [textResponse('The tests cover the fix; ship it.')] })
    const result = await call(h, { question: 'Is the fix complete?' })
    expect(result.isError).toBe(false)
    const value = payload(result)
    expect(value.status).toBe('ok')
    expect(value.advice).toBe('The tests cover the fix; ship it.')
    expect(value.advisor).toEqual({ id: 'general-text', name: ADVISOR_KINDS[0]?.label, provider: 'mock', model: 'advisor-model' })
    expect(value.note).toContain('weigh its advice')
    expect(value.usage).toEqual({ inputTokens: 10, outputTokens: 'The tests cover the fix; ship it.'.length })
    expect(Number.isInteger(value.durationMs)).toBe(true)
    const options = h.adapter.requests[0] as GenerateOptions
    expect(options.provider).toBe('mock')
    expect(options.model).toBe('advisor-model')
    expect(options.tools).toBeUndefined()
    expect(options.purpose).toBe('advisor')
  })

  it('passes an explicit advisor kind and the focus hint through to the request', async () => {
    const h = await setup({
      script: [textResponse('Second opinion here.')],
    })
    const result = await call(h, { advisor: 'general-text', question: 'Is the error handling complete?', focus: 'src/login.ts' })
    expect(payload(result).advisor).toEqual({ id: 'general-text', name: ADVISOR_KINDS[0]?.label, provider: 'mock', model: 'advisor-model' })
    const options = h.adapter.requests[0] as GenerateOptions
    const content = options.messages.flatMap(message => message.content)
      .flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    expect(content).toContain('Is the error handling complete?')
    expect(content).toContain('Focus: src/login.ts')
  })

  it('refuses with a readable status instead of throwing while the gate is off', async () => {
    const h = await setup({ gate: () => false })
    const result = await call(h, { question: 'Anything to add?' })
    expect(result.isError).toBe(false)
    const value = payload(result)
    expect(value.status).toBe('disabled')
    expect(value.note).toContain('Advisory consultation is off')
    // The gate is checked before the request is routed, so no advisor was asked.
    expect(value.advisor).toEqual({ id: 'general-text', name: ADVISOR_KINDS[0]?.label, provider: 'mock', model: 'advisor-model' })
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('fails closed when the gate itself cannot be read', async () => {
    const h = await setup({ gate: () => { throw new Error('config gone') } })
    const value = payload(await call(h, { question: 'Anything to add?' }))
    expect(value.status).toBe('disabled')
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('reports the capability off when no kind is enabled, without asking a model', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ enabled: false }) } })
    const value = payload(await call(h, { question: 'Anything to add?' }))
    expect(value.status).toBe('disabled')
    expect(value.note).toContain('Advisory consultation is off')
    expect(value.advisor).toBeUndefined()
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('names the enabled advisors when the requested one is not among them', async () => {
    const h = await setup()
    const value = payload(await call(h, { advisor: 'nope', question: 'Anything to add?' }))
    expect(value.status).toBe('unavailable')
    expect(value.note).toContain('No enabled advisor kind matches "nope"')
    expect(value.note).toContain(`general-text (${ADVISOR_KINDS[0]?.label})`)
    expect(h.adapter.requests).toHaveLength(0)
  })

  it('asks its own review question when the caller omits one', async () => {
    // The tool exists to have the work reviewed, and the transcript already
    // says what the work is. A caller forced to write a question would describe
    // its own work a second time, and that paraphrase is exactly the evidence
    // the advisor cannot check.
    const h = await setup({ script: [textResponse('Look at the retry path.')] })
    const value = payload(await call(h, {}))
    expect(value.status).toBe('ok')
    expect(h.adapter.requests).toHaveLength(1)
    const content = h.adapter.requests[0]?.messages.flatMap(message => message.content)
      .flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') ?? ''
    expect(content).toContain('Review the work in the transcript above')
  })

  it('reads a whitespace-only question as omitted rather than as a rejection', async () => {
    const h = await setup({ script: [textResponse('Nothing to change.')] })
    const value = payload(await call(h, { question: '   ' }))
    expect(value.status).toBe('ok')
    expect(h.adapter.requests).toHaveLength(1)
  })

  it('turns a failed advisor call into an outcome result, never an error result', async () => {
    const h = await setup({
      script: [[{ type: 'finish', reason: { kind: 'error', failure: { code: 'PROVIDER_ERROR', message: 'boom' } } }]],
    })
    const result = await call(h, { question: 'Is the fix complete?' })
    expect(result.isError).toBe(false)
    const value = payload(result)
    expect(value.status).toBe('unavailable')
    expect(value.note).toContain('failed before it produced an answer')
    expect(value.advice).toBeUndefined()
  })

  it('reports the gate before an unknown advisor is resolved', async () => {
    const h = await setup({ gate: () => false })
    const value = payload(await call(h, { advisor: 'missing', question: 'Anything to add?' }))
    expect(value.status).toBe('disabled')
  })
})
describe('live registry and kind gating', () => {
  it('projects current kind availability dynamically without re-registration', async () => {
    const h = await setup()
    const description = () => h.ctx.tools.getAll(h.agent).find(tool => tool.name === CONSULT_ADVISOR_TOOL)?.description
    expect(description()).toContain('general-text')
    expect(description()).toContain(ADVISOR_KINDS[0]?.description)
    h.advisors['general-text'] = entry({ enabled: false })
    expect(description()).toContain('(none configured and enabled)')
    h.advisors['general-text'] = entry({ model: '  ' })
    expect(description()).toContain('(none configured and enabled)')
    h.advisors['general-text'] = entry()
    expect(description()).toContain('general-text')
  })

  it('reads the only kind switch at call time and makes zero calls while it is off', async () => {
    const h = await setup({ advisors: { 'general-text': entry({ enabled: false }) }, script: [textResponse('Advice')] })
    expect(payload(await call(h, { question: 'Check it.' })).status).toBe('disabled')
    expect(h.adapter.requests).toHaveLength(0)
    h.advisors['general-text'] = entry()
    expect(payload(await call(h, { question: 'Check it.' })).status).toBe('ok')
    h.advisors['general-text'] = entry({ enabled: false })
    expect(payload(await call(h, { question: 'Check it.' })).status).toBe('disabled')
    expect(h.adapter.requests).toHaveLength(1)
  })

  it.each([{}, { 'general-text': entry({ provider: '' }) }, { 'general-text': entry({ model: '' }) }])(
    'reports the capability off for unconfigured or incomplete kind routes: %j', async advisors => {
      const h = await setup({ advisors })
      const value = payload(await call(h, { advisor: 'general-text', question: 'Check it.' }))
      expect(value.status).toBe('disabled')
      expect(value.note).toContain('Advisory consultation is off')
      expect(h.adapter.requests).toHaveLength(0)
    },
  )
})

describe('consultation echo', () => {
  /**
   * Render one value through the registered tool's own projection.
   *
   * Calling `renderConsultation` directly would pass even if the tool stopped
   * using it, which is the regression these cases exist to catch: the model only
   * ever sees what `output.render` produces.
   */
  function render(h: { ctx: Context; agent: Agent }, value: Parameters<typeof renderConsultation>[0]): string {
    const definition = h.ctx.tools.get(CONSULT_ADVISOR_TOOL, h.agent) as { output: { render: (args: unknown, value: unknown) => { type: string; text?: string }[] } }
    return definition.output.render({}, value).flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('')
  }

  /** A three-part answer, as the prompt asks the advisor to write one. */
  const STRUCTURED = [
    '1. Requirements check',
    '   - "add thousands separators" — met',
    '2. Risks and how to check them',
    '   - run npx vitest run',
    '3. Follow-up on earlier advice',
    '   - none',
  ].join('\n')

  it('hands the advice over as the Markdown the advisor wrote', async () => {
    // Escaping the newlines would collapse the three-part structure into one
    // unreadable line, which is exactly what the prompt asks the advisor to build.
    const h = await setup()
    const text = render(h, {
      status: 'ok',
      advisor: { id: 'general-text', name: '通用顾问', provider: 'magpie', model: 'group/glm-free' },
      advice: STRUCTURED,
      note: 'The advisor answered; weigh its advice against your own evidence and continue.',
      durationMs: 4400,
    })
    h.dispose()
    expect(text).not.toContain('\\n')
    expect(text.startsWith('1. Requirements check')).toBe(true)
    expect(text).toContain('\n   - run npx vitest run\n')
  })

  it('puts the answer before the bookkeeping', async () => {
    const h = await setup()
    const text = render(h, {
      status: 'ok',
      advisor: { id: 'general-text', name: '通用顾问', provider: 'magpie', model: 'group/glm-free' },
      advice: STRUCTURED,
      note: 'note',
      usage: { inputTokens: 1176, outputTokens: 85, totalTokens: 1261 },
      durationMs: 4400,
    })
    h.dispose()
    expect(text.indexOf('1. Requirements check')).toBe(0)
    expect(text.lastIndexOf('status: ok')).toBeGreaterThan(text.indexOf('Follow-up'))
    expect(text).toContain('tokens: 1176 in / 85 out')
  })

  it('leads with the note when there is no advice to show', async () => {
    // no-concerns and every failure settle without advice; an empty first line
    // would read as a result that failed to produce anything.
    const h = await setup()
    for (const status of ['no-concerns', 'timed-out', 'disabled', 'rejected'] as const) {
      const text = render(h, { status, note: `why ${status}`, durationMs: 0 })
      expect(text.startsWith(`why ${status}`)).toBe(true)
      expect(text).toContain(`status: ${status}`)
    }
    h.dispose()
  })

  it('keeps a truncated answer visible and says it was cut off', async () => {
    const h = await setup()
    const text = render(h, {
      status: 'truncated',
      advisor: { id: 'general-text', name: '通用顾问', provider: 'magpie', model: 'g' },
      advice: 'The CSV issue is real and you should',
      note: 'The advisor hit its output limit, so its advice may stop mid-sentence.',
      durationMs: 15000,
    })
    h.dispose()
    expect(text.startsWith('The CSV issue is real')).toBe(true)
    expect(text).toContain('output limit')
  })
})

describe('consultation presentation', () => {
  /** Reach the registered definition's presentation hooks. */
  function hooks(h: { ctx: Context; agent: Agent }) {
    return h.ctx.tools.get(CONSULT_ADVISOR_TOOL, h.agent) as {
      presentCall?: (args: unknown) => { card: string; title: string } | undefined
      presentResult?: (args: unknown, result: { content: readonly ContentBlock[]; isError: boolean; meta?: unknown }) => { card: string; title?: string; content?: readonly ContentBlock[] } | undefined
    }
  }

  it('shows a pending card titled with the advisor it will ask', async () => {
    const h = await setup()
    const view = hooks(h).presentCall?.({ advisor: 'general-text', question: 'Anything to add?' })
    // The pending state must read as a consultation in progress, and name the
    // advisor, because the reader is about to wait on that model.
    expect(view?.card).toBe('generic')
    expect(view?.title).toContain('咨询顾问')
    expect(view?.title).toContain('通用顾问')
    h.dispose()
  })

  it('falls back to a plain title when no advisor was named', async () => {
    const h = await setup()
    expect(hooks(h).presentCall?.({ question: 'Anything to add?' })?.title).toBe('咨询顾问')
    h.dispose()
  })

  it('replaces the pending card with the advice once the call settles', async () => {
    const h = await setup({ script: [textResponse('The tests cover the fix; ship it.')] })
    const result = await call(h, { question: 'Is the fix complete?' })
    const view = hooks(h).presentResult?.({ question: 'Is the fix complete?' }, result)
    // The completed card shows the advice itself, not the raw tool payload.
    expect(view?.card).toBe('generic')
    expect(view?.title).toContain('通用顾问')
    const text = (view?.content ?? []).flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    expect(text).toContain('The tests cover the fix; ship it.')
    h.dispose()
  })

  it('names the outcome in the title when there is no advice to show', async () => {
    // `call` drives the tool directly, so the advisor consumes the first script
    // entry; only a test that runs a whole Agent turn needs a lead-in response.
    const h = await setup({ script: [textResponse('NO_CONCERNS')] })
    const result = await call(h, { question: 'Anything wrong?' })
    expect((result.meta as { status?: string }).status).toBe('no-concerns')
    const view = hooks(h).presentResult?.({ question: 'Anything wrong?' }, result)
    expect(view, JSON.stringify({ isError: result.isError })).toBeDefined()
    expect(view?.title).toContain('无异议')
    h.dispose()
  })

  it('keeps the raw result when the call failed', async () => {
    const h = await setup()
    // A failed call has no projection to show; returning a view would replace
    // the error text with an empty card.
    const view = hooks(h).presentResult?.({ question: 'q' }, { content: [{ type: 'text', text: 'boom' }], isError: true })
    expect(view).toBeUndefined()
    h.dispose()
  })
})
