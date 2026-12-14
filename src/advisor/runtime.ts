/**
 * The advisor runtime: one independent second-model consultation.
 *
 * An advisor is not a subagent and not a Team member. It is one ordinary model
 * request on the kind's configured route, sent from here rather than from the Agent
 * loop: `ctx.llm.stream` with no `tools` and no `toolHistory`, so the model has
 * nothing to call and can only answer in text. The request leaves no Session
 * event and spends none of the main conversation's tokens; only the settled
 * usage is reported back to the caller.
 *
 * Every way a consultation can end becomes an outcome. An advisor that is
 * unreachable, slow, cut short, or handed more context than it can read must
 * never fail the main Agent's tool call: the caller turns the outcome into one
 * sentence the main model reads and continues from.
 *
 * @module dsh-agent-team-presets/advisor/runtime
 */

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    /** An advisor consultation: an auxiliary request, never a Session step. */
    advisor: true
  }
}

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import {
  BlockAssembler,
  CONTEXT_WINDOW_EXCEEDED_CODE,
  HarnessError,
  isContextWindowExceededError,
  ReasoningEffortId,
} from '@deepseek-ai/dsh-llm'
import type {
  FinishReason,
  GenerateOptions,
  LlmFailure,
  RequestMessage,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { AdvisorEntry, AdvisorKind } from '../types.ts'
import { captureTranscript } from './capture.ts'
import { consultationContent, isNoConcerns } from './prompts.ts'
import { ADVISOR_KINDS, advisorKindOf } from './kinds.ts'
import type { AdvisorKindSpec } from './kinds.ts'
import type {
  ResolvedAdvisor,
  AdvisorOutcome,
  AdvisorRuntime,
  AdvisorUsage,
  ConsultationRequest,
  ConsultationResult,
} from './types.ts'

/**
 * The live configuration one advisor runtime reads.
 *
 * Narrowed to the fields a consultation uses, so a full plugin `Config` is
 * accepted as it is while a test can supply exactly these references.
 */
export interface AdvisorConfig {
  readonly advisors: { get(): Partial<Record<AdvisorKind, AdvisorEntry>> }
}

/** One sentence per outcome, so the main model can act on a settled call. */
const NOTES = {
  ok: 'The advisor answered; weigh its advice against your own evidence and continue.',
  truncated: 'The advisor hit its output limit, so its advice may stop mid-sentence.',
  noConcerns: 'The advisor found nothing to add; continue with your current plan.',
  noRoute: 'That advisor has no model route configured, so no second opinion was requested.',
  unavailable: 'The advisor model could not be reached; continue with your own judgement.',
  failed: 'The advisor request failed before it produced an answer; continue with your own judgement.',
  empty: 'The advisor returned no usable answer; continue with your own judgement.',
  noFinish: 'The advisor stream ended without a terminal result, so its answer is not trusted.',
  toolCalls: 'The advisor tried to call a tool, which it cannot do, so its answer is not trusted.',
  overflow: "The captured context did not fit the advisor model's input budget; continue with your own judgement, and consult again with a narrower question.",
  overflowBudget: "The configured context budget is too small to send even the question; ask a narrower question, then consult again.",
  timedOut: 'The advisor did not answer within its time limit; continue with your own judgement.',
  cancelled: 'The consultation was cancelled; continue with your own judgement.',
} as const

/** The reason an advisor request was aborted, read at settlement time. */
interface AbortState {
  timedOut: boolean
}

/**
 * The images one route can actually receive.
 *
 * The Host is the only authority here: `resolveModelInfo` reports the modalities
 * the exact provider/model pair declares, and a pair that declares none is
 * unknown rather than unlimited. An unknown or text-only route gets no images —
 * the adapter would reject the request, and the consultation still has the text
 * and says how many images it could not see.
 * @param ctx - host context providing the model runtime.
 * @param provider - the advisor route's provider.
 * @param model - the advisor route's model.
 * @param images - the images the Session carried.
 * @returns the images this route accepts; empty when it accepts none.
 */
async function imagesFor(
  ctx: Context,
  provider: string,
  model: string,
  images: readonly ImageAttachmentRef[],
): Promise<readonly ImageAttachmentRef[]> {
  try {
    const info = await ctx.llm.resolveModelInfo(provider, model)
    return info.inputModalities?.includes('image') === true ? images : []
  } catch (_unresolvable) {
    // A route whose capability cannot be read is treated as text-only: sending
    // image blocks to it would fail the whole consultation instead of the part
    // that could not be delivered.
    return []
  }
}

/**
 * Create the advisor runtime one plugin mount shares.
 *
 * The runtime is stateless between consultations: it reads the live kind
 * routes on every call, and each consultation captures only the Session it was
 * asked about.
 * @param ctx - host context providing the model runtime.
 * @param config - live configuration with the global gate and the configured kind routes.
 * @returns the runtime the `consult_advisor` tool and the review hooks share.
 */
export function createAdvisorRuntime(ctx: Context, config: AdvisorConfig): AdvisorRuntime {
  function resolve(kind: AdvisorKind): ResolvedAdvisor | undefined {
    const spec = advisorKindOf(kind)
    // A caller may hand this runtime a partial configuration (a test harness, or
    // an older host that predates the record). A missing record means no route,
    // never a throw into the Agent loop.
    const entry = config.advisors?.get()?.[kind]
    if (spec === undefined || entry === undefined || !entry.enabled
      || entry.provider.trim() === '' || entry.model.trim() === '') return undefined
    return { spec, entry }
  }
  const enabledKinds = (): AdvisorKindSpec[] => ADVISOR_KINDS.filter(spec => resolve(spec.kind) !== undefined)
  /**
   * Whether any advisor can answer right now.
   *
   * There is no deployment-wide switch any more: each kind carries its own, and
   * the capability exists exactly when at least one kind is switched on with a
   * complete route. That keeps the two levels from contradicting each other —
   * a global switch could say "on" while every kind said "off", or the reverse.
   */
  const isEnabled = (): boolean => enabledKinds().length > 0

  /**
   * Run one consultation and settle it.
   *
   * A consultation is bounded twice: by its wall clock (a timer aborts the
   * request) and by the turn's own signal (a user cancellation settles it
   * immediately). Whichever happens first wins the race, so an adapter that
   * ignores cancellation still cannot hold the main Agent's tool call.
   */
  async function consult(request: ConsultationRequest): Promise<ConsultationResult> {
    const startedAt = Date.now()
    const { agent, kind } = request
    const kindSpec = advisorKindOf(kind)

    const settle = (
      outcome: AdvisorOutcome,
      note: string,
      extra?: { readonly advice?: string | undefined; readonly usage?: AdvisorUsage | undefined },
    ): ConsultationResult => ({
      outcome,
      memberId: kind,
      memberName: kindSpec?.label ?? kind,
      note,
      ...extra?.advice === undefined ? {} : { advice: extra.advice },
      ...extra?.usage === undefined ? {} : { usage: extra.usage },
      durationMs: Math.max(0, Date.now() - startedAt),
    })

    if (request.signal.aborted) return settle('cancelled', NOTES.cancelled)
    const resolved = resolve(kind)
    if (resolved === undefined) return settle('unavailable', NOTES.noRoute)
    const { spec, entry } = resolved
    const provider = entry.provider.trim()
    const model = entry.model.trim()
    const { maxContextChars: contextBudget, maxOutputTokens: tokenBudget, timeoutMs } = spec.budgets

    const question = request.question.trim()
    const focus = request.focus === undefined ? undefined : request.focus.trim()
    const focusValue = focus === undefined || focus === '' ? undefined : focus
    const system = spec.prompt
    // The fixed part of the request is reserved before the transcript is cut:
    // a budget that cannot even carry the question cannot carry a consultation.
    const envelope = consultationContent({ transcript: '', question, focus: focusValue, kind })
    const transcriptBudget = contextBudget - envelope.length
    if (transcriptBudget <= 0) return settle('context-overflow', NOTES.overflowBudget)

    const transcript = captureTranscript(agent.session.deriveMessages(), { maxChars: transcriptBudget })
    // An image the user attached or a tool result carried is often the whole
    // question, so it is handed to the request when this exact route accepts
    // images. The capability is asked of the Host rather than assumed: a route
    // that declares text only would reject the request outright, and a
    // consultation that silently dropped the screenshot would answer a question
    // the user did not ask.
    const sendable = transcript.images.length === 0
      ? []
      : await imagesFor(ctx, provider, model, transcript.images)
    const dropped = transcript.images.length - sendable.length
    const messages: RequestMessage[] = [{
      role: 'user',
      content: [
        {
          type: 'text',
          text: consultationContent({
            transcript: transcript.text,
            question,
            focus: focusValue,
            kind,
            images: { attached: sendable.length, dropped },
          }),
        },
        ...sendable.map(attachment => ({ type: 'image' as const, attachment })),
      ],
    }]

    const controller = new AbortController()
    const abortState: AbortState = { timedOut: false }
    const aborted = (): ConsultationResult => abortState.timedOut
      ? settle('timed-out', NOTES.timedOut)
      : settle('cancelled', NOTES.cancelled)
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        abortState.timedOut = true
        controller.abort(new HarnessError('advisor consultation exceeded its time limit', 'ADVISOR_TIMEOUT'))
      }, timeoutMs)
      : undefined
    const forward = (): void => { controller.abort(request.signal.reason) }
    if (request.signal.aborted) forward()
    else request.signal.addEventListener('abort', forward, { once: true })
    // Settles the moment either bound fires, even when the adapter never ends.
    const deadline = new Promise<ConsultationResult>(resolve => {
      const done = (): void => { resolve(aborted()) }
      if (controller.signal.aborted) done()
      else controller.signal.addEventListener('abort', done, { once: true })
    })

    /** Send the one request and read it back; every failure settles, none throws. */
    async function consultOnce(): Promise<ConsultationResult> {
      const assembler = new BlockAssembler()
      let finish: FinishReason | undefined
      const options: GenerateOptions = {
        provider,
        model,
        ...entry.thinkingEffort.trim() === '' ? {} : { reasoningEffort: ReasoningEffortId(entry.thinkingEffort.trim()) },
        system,
        messages,
        ...tokenBudget > 0 ? { maxTokens: tokenBudget } : {},
        temperature: 0,
        signal: controller.signal,
        purpose: 'advisor',
      }
      try {
        const stream: AsyncIterable<StreamChunk> = ctx.llm.stream(options)
        for await (const chunk of stream) {
          if (controller.signal.aborted) return aborted()
          assembler.push(chunk)
          if (chunk.type === 'finish') {
            finish = chunk.reason
            break
          }
        }
      } catch (error: unknown) {
        return controller.signal.aborted ? aborted() : settle('unavailable', failureNote(error))
      }
      if (controller.signal.aborted) return aborted()
      const usage = usageOf(assembler)
      const advice = assembler.blocks()
        .flatMap(block => block.type === 'text' ? [block.text] : [])
        .join('\n')
        .trim()
      if (finish === undefined) return settle('unavailable', NOTES.noFinish)
      switch (finish.kind) {
        case 'error':
          return contextOverflowed(finish.failure)
            ? settle('context-overflow', NOTES.overflow)
            : settle('unavailable', NOTES.failed)
        case 'aborted':
          return aborted()
        case 'max-tokens':
          return advice === ''
            ? settle('unavailable', NOTES.empty)
            : settle('truncated', NOTES.truncated, { advice, usage })
        case 'tool-calls':
          return settle('unavailable', NOTES.toolCalls)
        case 'stop':
          if (advice === '') return settle('unavailable', NOTES.empty)
          return isNoConcerns(advice)
            ? settle('no-concerns', NOTES.noConcerns)
            : settle('ok', NOTES.ok, { advice, usage })
        default:
          // Merge-extensible union: an unknown finish reason is not a usable answer.
          return settle('unavailable', NOTES.noFinish)
      }
    }

    try {
      const running = consultOnce().catch((error: unknown) => controller.signal.aborted
        ? aborted()
        : settle('unavailable', failureNote(error)))
      return await Promise.race([running, deadline])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      request.signal.removeEventListener('abort', forward)
    }
  }

  return { isEnabled, enabledKinds, resolve, consult }
}

/** The usage one consultation consumed, in the contract's shape. */
function usageOf(assembler: BlockAssembler): AdvisorUsage | undefined {
  const usage = assembler.usage
  if (usage === undefined) return undefined
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    ...usage.totalTokens === undefined ? {} : { totalTokens: usage.totalTokens },
  }
}

/**
 * Whether a provider failure says the request was larger than the model's input.
 * @param failure - the terminal failure the adapter reported.
 * @returns whether the consultation ran out of context rather than of capability.
 */
function contextOverflowed(failure: LlmFailure): boolean {
  return failure.code === CONTEXT_WINDOW_EXCEEDED_CODE
    || isContextWindowExceededError(`${failure.code} ${failure.message}`)
}

/** One model-facing sentence for a failed call, without quoting provider detail. */
function failureNote(error: unknown): string {
  if (error instanceof HarnessError) return `${NOTES.unavailable} (${error.code})`
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return `${NOTES.unavailable} (${error.code})`
  }
  return NOTES.unavailable
}
