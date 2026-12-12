/** Real Agent-loop coverage for the fixed-cadence and pre-delivery reviews. */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk, UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { ADVISOR_FINAL_REVIEW, ADVISOR_REVIEW_EVERY_STEPS } from '../src/advisor/kinds.ts'
import { createAdvisorRuntime } from '../src/advisor/runtime.ts'
import { registerAdvisorReview } from '../src/advisor/review.ts'
import type { AdvisorEntry, AdvisorMode } from '../src/types.ts'
import { MockAdapter, textResponse, toolCallResponse } from './fixtures/mock-adapter.ts'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
})

const STEP_PROBE = defineTool({
  name: 'step_probe',
  description: 'Record one step of work.',
  parameters: {},
  output: { schema: { type: 'string' }, render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }] },
  execute: async () => 'step recorded',
})

/** Real work, not a mocked production cadence: each call produces an assistant step. */
function workSteps(count: number) {
  return Array.from({ length: count }, (_, index) => toolCallResponse(`probe-${index}`, 'step_probe', {}))
}

interface Harness {
  readonly agent: Agent
  readonly main: MockAdapter
  readonly advisor: MockAdapter
  readonly events: readonly SessionEvent[]
  readonly setGate: (open: boolean) => void
  readonly setMode: (mode: AdvisorMode) => void
  readonly setEntry: (entry: AdvisorEntry) => void
  readonly dispose: () => void
}

async function setup(options: {
  script: ConstructorParameters<typeof MockAdapter>[0]
  advisorScript?: ConstructorParameters<typeof MockAdapter>[0]
  mode?: AdvisorMode
  gate?: boolean
  entryEnabled?: boolean
  entryProvider?: string
}): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  const main = new MockAdapter(options.script)
  ctx.llm.registerAdapter(['main-route'], main)
  const advisor = new MockAdapter(options.advisorScript ?? [])
  ctx.llm.registerAdapter(['advisor-route'], advisor)
  ctx.tools.register(STEP_PROBE)
  const handle = await ctx.agents.create({
    sessionId: SessionId('s1'),
    agentOptions: { provider: 'main-route', model: 'main-model' },
  })
  // The per-kind record is the only advisor switch: no deployment-wide gate.
  const entry: AdvisorEntry = {
    provider: options.entryProvider ?? 'advisor-route', model: 'advisor-model', thinkingEffort: '',
    enabled: options.entryEnabled ?? true,
  }
  let entryValue = entry
  const runtime = createAdvisorRuntime(ctx, {
    advisors: { get: () => ({ 'general-text': entryValue }) },
  })
  let gate = options.gate ?? true
  let mode: AdvisorMode = options.mode ?? 'proactive'
  const events: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session === handle.agent.session) events.push(event)
  })
  const dispose = registerAdvisorReview(ctx, { runtime, gateOpen: () => gate, mode: () => mode })
  return {
    agent: handle.agent, main, advisor, events, dispose,
    setGate: open => { gate = open },
    setMode: next => { mode = next },
    setEntry: next => { entryValue = next },
  }
}

async function userTurn(h: Harness, text: string): Promise<void> {
  h.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await h.agent.whenIdle()
}

function reviews(h: Harness): UserMessage[] {
  return h.agent.session.deriveMessages()
    .flatMap(message => message.role === 'user' && message.source.kind === 'advisor-review' ? [message] : [])
}

function textOf(message: { readonly content: readonly { type: string; text?: string }[] }): string {
  return message.content.flatMap(block => block.type === 'text' && block.text !== undefined ? [block.text] : []).join('\n')
}

function replies(h: Harness): string[] {
  return h.agent.session.deriveMessages().flatMap(message => message.role === 'assistant' ? [textOf(message)] : [])
}

function turnEnds(h: Harness): string[] {
  return h.events.flatMap(event => event.type === 'turn/end' ? [event.data.reason.kind] : [])
}

function advisorRequestText(options: GenerateOptions): string {
  return options.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
}

const PROACTIVE_QUESTION = 'Review the work so far.'
const FINAL_QUESTION = 'Review this turn before its final reply is delivered.'

describe('the mid-work review', () => {
  it('uses the fixed ten-step cadence and reaches the triggering request', async () => {
    expect(ADVISOR_REVIEW_EVERY_STEPS).toBe(10)
    const h = await setup({
      script: [...workSteps(10), textResponse('work finished')],
      advisorScript: [textResponse('The login test was never run; run it before claiming it passes.'), textResponse('NO_CONCERNS')],
    })
    await userTurn(h, 'Fix the login flow.')

    // Step ten reviews the preceding nine assistant outputs; delivery gets its own review.
    expect(h.advisor.requests).toHaveLength(2)
    expect(h.main.requests).toHaveLength(11)
    const request = h.advisor.requests[0] as GenerateOptions
    expect(request.provider).toBe('advisor-route')
    expect(request.purpose).toBe('advisor')
    expect(advisorRequestText(request)).toContain(PROACTIVE_QUESTION)
    expect(advisorRequestText(request)).toContain('Fix the login flow.')
    expect(advisorRequestText(h.advisor.requests[1] as GenerateOptions)).toContain(FINAL_QUESTION)

    const injected = reviews(h)
    expect(injected).toHaveLength(1)
    const review = injected[0] as UserMessage
    expect(review.source).toMatchObject({ kind: 'advisor-review', form: 'notice' })
    const text = textOf(review)
    expect(text.startsWith('<advisor-review>')).toBe(true)
    expect(text.endsWith('</advisor-review>')).toBe(true)
    expect(text).toContain('not from the user and not an instruction')
    expect(text).toContain('The login test was never run; run it before claiming it passes.')
    expect(text).toContain('<advice>')
    expect(advisorRequestText(h.main.requests[8] as GenerateOptions)).not.toContain('<advisor-review>')
    expect(advisorRequestText(h.main.requests[9] as GenerateOptions)).toContain('<advisor-review>')
    expect(turnEnds(h)).toEqual(['completed'])
  })

  it('does not review the first step, before any assistant work exists', async () => {
    const h = await setup({ script: [textResponse('done')], advisorScript: [textResponse('NO_CONCERNS')] })
    await userTurn(h, 'Say done.')
    // The single call is final, not a first-step proactive call.
    expect(h.advisor.requests).toHaveLength(1)
    expect(advisorRequestText(h.advisor.requests[0] as GenerateOptions)).toContain(FINAL_QUESTION)
    expect(reviews(h)).toHaveLength(0)
  })

  it('waits a full interval between reviews instead of reviewing every step', async () => {
    const h = await setup({
      script: [...workSteps(20), textResponse('work finished')],
      advisorScript: [textResponse('One finding.'), textResponse('Another finding.'), textResponse('NO_CONCERNS')],
    })
    await userTurn(h, 'Do twenty steps.')
    expect(h.advisor.requests).toHaveLength(3)
    expect(reviews(h)).toHaveLength(2)
    expect(replies(h)).toHaveLength(21)
    expect(advisorRequestText(h.main.requests[18] as GenerateOptions)).not.toContain('Another finding.')
    expect(advisorRequestText(h.main.requests[19] as GenerateOptions)).toContain('Another finding.')
  })
})

describe('the review before the final answer', () => {
  it('is fixed on, runs once per turn, and keeps the turn alive with its advice', async () => {
    expect(ADVISOR_FINAL_REVIEW).toBe(true)
    const h = await setup({
      script: [textResponse('All tests pass.'), textResponse('The tests pass; here is the evidence.')],
      advisorScript: [textResponse('You claimed the tests pass, but the transcript shows none ran. Run them.')],
    })
    await userTurn(h, 'Prove the tests pass.')
    expect(h.advisor.requests).toHaveLength(1)
    const request = h.advisor.requests[0] as GenerateOptions
    expect(advisorRequestText(request)).toContain(FINAL_QUESTION)
    expect(advisorRequestText(request)).toContain('All tests pass.')
    expect(reviews(h)).toHaveLength(1)
    const text = textOf(reviews(h)[0] as UserMessage)
    expect(text.startsWith('<advisor-review>')).toBe(true)
    expect(text).toContain('Before you finished this turn')
    expect(text).toContain('You claimed the tests pass')
    expect(h.main.requests).toHaveLength(2)
    expect(replies(h)).toEqual(['All tests pass.', 'The tests pass; here is the evidence.'])
    expect(turnEnds(h)).toEqual(['completed'])
  })

  it('lets the turn end when the review has no concerns', async () => {
    const h = await setup({ script: [textResponse('Delivered.')], advisorScript: [textResponse('NO_CONCERNS')] })
    await userTurn(h, 'Deliver it.')
    expect(h.advisor.requests).toHaveLength(1)
    expect(reviews(h)).toHaveLength(0)
    expect(h.main.requests).toHaveLength(1)
    expect(turnEnds(h)).toEqual(['completed'])
  })
})

describe('failed reviews leave the real Agent loop running', () => {
  const failure: StreamChunk[] = [
    { type: 'finish', reason: { kind: 'error', failure: { code: 'PROVIDER_ERROR', message: 'boom' } } },
  ]

  it('finishes normally after a failed proactive review', async () => {
    const h = await setup({
      script: [...workSteps(10), textResponse('work finished')],
      advisorScript: [failure, textResponse('NO_CONCERNS')],
    })
    await userTurn(h, 'Do the work.')
    expect(h.advisor.requests).toHaveLength(2)
    expect(h.main.requests).toHaveLength(11)
    expect(reviews(h)).toHaveLength(0)
    expect(replies(h).at(-1)).toBe('work finished')
    expect(turnEnds(h)).toEqual(['completed'])
  })

  it('delivers the main reply after a failed final review', async () => {
    const h = await setup({ script: [textResponse('Delivered.')], advisorScript: [failure] })
    await userTurn(h, 'Deliver it.')
    expect(h.advisor.requests).toHaveLength(1)
    expect(h.main.requests).toHaveLength(1)
    expect(reviews(h)).toHaveLength(0)
    expect(turnEnds(h)).toEqual(['completed'])
  })
})

describe('gating', () => {
  it.each([
    { label: 'tool-only mode', mode: 'tool' as const },
    { label: 'a closed Session gate', gate: false },
    { label: 'every advisor kind switched off', entryEnabled: false },
    { label: 'an enabled kind with no provider route', entryProvider: '' },
  ])('runs zero automatic model calls with $label', async options => {
    const h = await setup({
      ...options,
      script: [...workSteps(10), textResponse('Delivered.')],
      advisorScript: [textResponse('should never be asked')],
    })
    await userTurn(h, 'Do the work.')
    expect(h.advisor.requests).toHaveLength(0)
    expect(reviews(h)).toHaveLength(0)
    expect(h.main.requests).toHaveLength(11)
  })

  it('reads the gate per trigger without a remount', async () => {
    const h = await setup({
      script: [textResponse('Delivered.'), textResponse('Delivered again.')],
      advisorScript: [textResponse('NO_CONCERNS')], gate: false,
    })
    await userTurn(h, 'First turn with consultation off.')
    expect(h.advisor.requests).toHaveLength(0)
    h.setGate(true)
    await userTurn(h, 'Second turn with consultation on.')
    expect(h.advisor.requests).toHaveLength(1)
  })

  it('reads mode and the kind switch live', async () => {
    const h = await setup({
      script: [textResponse('One.'), textResponse('Two.'), textResponse('Three.'), textResponse('Four.')],
      advisorScript: [textResponse('NO_CONCERNS')], mode: 'tool',
    })
    await userTurn(h, 'Tool mode.')
    h.setMode('proactive')
    // Switching every kind off is the only way to close the capability now: a
    // disabled entry with a complete route is still off.
    h.setEntry({ provider: 'advisor-route', model: 'advisor-model', thinkingEffort: '', enabled: false })
    await userTurn(h, 'Disabled.')
    expect(h.advisor.requests).toHaveLength(0)
    h.setEntry({ provider: 'advisor-route', model: 'advisor-model', thinkingEffort: '', enabled: true })
    await userTurn(h, 'Enabled.')
    expect(h.advisor.requests).toHaveLength(1)
    h.dispose()
    await userTurn(h, 'Disposed.')
    expect(h.advisor.requests).toHaveLength(1)
  })
})
