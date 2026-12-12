/** The `consult_advisor` tool: root-only registration, the runtime gate, and readable refusals. */
import { afterEach, describe, expect, it } from 'vitest'
import { executeTool } from './fixtures/execute-tool.ts'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createAdvisorRuntime } from '../src/advisor/runtime.ts'
import { CONSULT_ADVISOR_TOOL, registerAdvisorTool } from '../src/advisor/tool.ts'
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
  await ctx.plugin(AgentLoop, { agents: [] })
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

/** The parsed JSON record one tool result carries. */
function payload(result: { readonly content: readonly ContentBlock[] }): Record<string, unknown> {
  return JSON.parse(resultText(result)) as Record<string, unknown>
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

  it('returns a readable rejection for an empty question instead of spending a call', async () => {
    const h = await setup()
    const value = payload(await call(h, { question: '   ' }))
    expect(value.status).toBe('rejected')
    expect(value.note).toContain('question was empty')
    expect(h.adapter.requests).toHaveLength(0)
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
    const description = () => h.ctx.tools.schemas(h.agent).find(tool => tool.name === CONSULT_ADVISOR_TOOL)?.description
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
