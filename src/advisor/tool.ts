/**
 * The model-facing `consult_advisor` tool.
 *
 * It is installed in one Session-root Agent scope, so a teammate never sees it,
 * and it stays installed while the Session's advisory gate can still change:
 * the gate is read at call time, not at registration time, so switching
 * consultation off in the composer never leaves a live tool behind and
 * switching it on never needs a re-registration.
 *
 * The tool is a thin adapter. It resolves a kind, checks the gate, and hands
 * the consultation to the runtime that every caller shares; a refused or failed
 * consultation is a readable JSON result, never a throw, because the main model
 * has to continue its own task either way.
 *
 * @module dsh-agent-team-presets/advisor/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { InferValue, ToolResult, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ToolCallView, ToolResultView } from '@deepseek-ai/dsh-tools'
import { advisorKindOf } from './kinds.ts'
import type { AdvisorKindSpec } from './kinds.ts'
import type { AdvisorRuntime, ConsultationResult, ResolvedAdvisor } from './types.ts'

/** Tool identity, addressed by presets, tests, and the model. */
export const CONSULT_ADVISOR_TOOL = 'consult_advisor'

/**
 * Every status the tool can report.
 *
 * The first seven mirror the runtime's outcomes; the last two are refusals this
 * tool settles itself, before any advisor is asked.
 */
const STATUSES = [
  'ok',
  'truncated',
  'no-concerns',
  'unavailable',
  'context-overflow',
  'timed-out',
  'cancelled',
  'disabled',
  'rejected',
] as const

const CONSULT_ADVISOR_DESCRIPTION = 'Ask an independent advisor model to review your work. This tool takes no required parameters: your conversation so far is forwarded automatically — the task, tool calls and results, and what you have written in this turn — up to the advisor\'s context budget, so very early messages may be trimmed and a marker shows where. The advisor holds no tools — it cannot read files, run commands, or change anything — so it judges your work from that transcript alone. It runs on its own model route and returns advice as text; the decision to follow it stays with you. Consult it when a requirement is open to interpretation, when an approach is not converging, or before you declare the work done. It answers NO_CONCERNS when it finds nothing worth changing.'

/**
 * The question asked when the caller supplies none.
 *
 * It names the review the advisor's own instructions already describe, rather
 * than asking something new: the prompt's three-part structure (requirements,
 * risks, earlier advice) is what the answer must contain, so the default only
 * has to point at the transcript and let that structure do the work.
 */
const DEFAULT_CONSULT_QUESTION = 'Review the work in the transcript above and tell me what I must change or check before I go on.'

/** The advisor that answered, so the caller knows which route was spent. */
const ADVISOR_IDENTITY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    name: { type: 'string', required: true },
    provider: { type: 'string', required: true },
    model: { type: 'string', required: true },
    /** Thinking effort the consultation ran at; absent when the route sets none. */
    thinkingEffort: { type: 'string' },
  },
} as const

/** What one consultation cost, kept apart from the main model's accounting. */
const ADVISOR_USAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    inputTokens: { type: 'integer', required: true },
    outputTokens: { type: 'integer', required: true },
    totalTokens: { type: 'integer' },
  },
} as const

const CONSULT_VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', required: true, enum: [...STATUSES] },
    advisor: ADVISOR_IDENTITY_SCHEMA,
    advice: { type: 'string' },
    note: { type: 'string', required: true },
    usage: ADVISOR_USAGE_SCHEMA,
    durationMs: { type: 'integer', required: true },
  },
} as const

/**
 * Register the `consult_advisor` tool in one Session-root Agent scope.
 * @param ctx - host context carrying the live agent registry.
 * @param agent - the exact Session-root Agent that owns the tool.
 * @param runtime - the advisor runtime this mount shares with the review hooks.
 * @param isEnabled - reads whether advisory consultation is on for this Session
 *   right now; it is called per consultation, so the composer switch applies
 *   without re-registering anything.
 * @returns the disposer that removes the tool, for hot reload and teardown. A
 *   teammate Session gets an empty disposer and never sees the tool.
 */
export function registerAdvisorTool(
  ctx: Context,
  agent: Agent,
  runtime: AdvisorRuntime,
  isEnabled: () => boolean,
): () => void {
  // Registration is the boundary, not a per-call check: a teammate must not
  // discover the tool at all, which is what scoped discovery reads.
  if (agent.session.header.origin === 'subagent') return () => {}
  const definition = defineTool({
    name: CONSULT_ADVISOR_TOOL,
    description: CONSULT_ADVISOR_DESCRIPTION,
    parameters: {
      advisor: { type: 'string', description: 'Advisor kind to consult, using an available kind id. Omit to use the first enabled kind.' },
      question: { type: 'string', description: 'Optional. What you want a second opinion on. Omit it to ask the advisor to review the work as a whole, which is what this tool is built for.' },
      focus: { type: 'string', description: 'Optional hint narrowing what part of the Session matters, such as a file, a requirement, or a decision.' },
    },
    output: {
      schema: CONSULT_VALUE_SCHEMA,
      // The advice is what the caller has to read and act on, so it is rendered
      // as the Markdown the advisor wrote, first, at full length. A raw
      // `JSON.stringify` would escape every newline into a literal `\n` and turn
      // a three-part answer into one unreadable line, and it would put the
      // provider and token counts in front of the answer. The bookkeeping is
      // still there, after the advice, because a caller deciding whether to
      // consult again needs to know what the last one cost.
      render: (_args: unknown, value: InferValue<typeof CONSULT_VALUE_SCHEMA>): [{ type: 'text'; text: string }] => [
        { type: 'text', text: renderConsultation(value) },
      ],
      // The rendered text is for the model; this keeps the same value reachable
      // as data for presenters, client renderers, and tests that assert on the
      // outcome rather than on its prose.
      presentationMeta: (_args: unknown, value: InferValue<typeof CONSULT_VALUE_SCHEMA>): InferValue<typeof CONSULT_VALUE_SCHEMA> => value,
    },
    // The two states a consultation shows in the transcript. Both are pure: a
    // replay of the session log renders the same cards, so neither may read the
    // clock, the Session, or any registry. The elapsed time the reader sees is
    // the client's own timer around the pending card, not a number computed here.
    presentCall: (args: unknown): ToolCallView => {
      const advisor = (args as { advisor?: unknown }).advisor
      return {
        card: 'generic',
        title: advisor === undefined || typeof advisor !== 'string'
          ? '咨询顾问'
          : `咨询顾问 · ${advisorKindOf(advisor)?.label ?? advisor}`,
        kind: 'other',
      }
    },
    presentResult: (_args: unknown, result: ToolResult): ToolResultView | undefined => {
      const value = result.meta as InferValue<typeof CONSULT_VALUE_SCHEMA> | undefined
      // A failed call or a result without a projection keeps the pending title
      // and the raw content: there is nothing better to show than what the model
      // itself was told.
      if (result.isError || value === undefined) return undefined
      return {
        card: 'generic',
        title: consultationTitle(value),
        content: [{ type: 'text', text: renderConsultation(value) }],
      }
    },
    async execute(args, exec) {
      const caller = callingRoot(ctx, exec)
      const startedAt = Date.now()
      let enabled = false
      try {
        enabled = runtime.isEnabled() && isEnabled()
      } catch {
        // A gate that cannot be read is closed: consulting costs a model call.
        enabled = false
      }
      if (!enabled) {
        return {
          status: 'disabled' as const,
          ...resolvedIdentity(runtime),
          note: 'Advisory consultation is off for this Session. Switch it on with the Advisory team control in the composer\'s model menu, then ask again; this call did not reach any advisor.',
          durationMs: 0,
        }
      }
      const available = runtime.enabledKinds()
      const kind = args.advisor === undefined ? available[0]?.kind : advisorKindOf(args.advisor)?.kind
      const advisor = kind === undefined ? undefined : runtime.resolve(kind)
      if (advisor === undefined) {
        return {
          status: 'unavailable' as const,
          note: available.length === 0
            ? 'No enabled advisor kind has a configured model route, so no second opinion was requested. The user can enable a kind and configure its route on the plugin\'s advisory settings page.'
            : `No enabled advisor kind matches "${args.advisor ?? ''}". Available advisor kinds: ${describeKinds(available)}. Omit advisor to use the first enabled kind.`,
          durationMs: 0,
        }
      }
      // An absent question is the normal case, not an error: the tool exists to
      // have the work reviewed, and the transcript already says what the work
      // is. Requiring a question would make the caller describe the work a
      // second time — and a caller that paraphrases its own work is exactly the
      // evidence the advisor cannot check. A blank string is read the same way,
      // because a model that filled the field with whitespace meant to omit it.
      const asked = args.question?.trim() ?? ''
      const question = asked === '' ? DEFAULT_CONSULT_QUESTION : asked
      const settled = await runtime.consult({
        agent: caller,
        kind: advisor.spec.kind,
        question,
        ...args.focus === undefined ? {} : { focus: args.focus },
        signal: exec.signal,
      })
      return payload(settled, advisor, startedAt)
    },
  })
  // defineTool copies options.description eagerly in rc.5. The registry retains
  // the returned definition, and schemas() reads its description per projection,
  // so install the live getter on that definition rather than on the options.
  Object.defineProperty(definition, 'description', {
    enumerable: true,
    get: () => `${CONSULT_ADVISOR_DESCRIPTION}\n\nAvailable advisor kinds: ${describeKinds(runtime.enabledKinds()) || '(none configured and enabled)'}.`,
  })
  return agent.ctx.tools.register(definition)
}

/**
 * Require the exact live Session root behind one call.
 * @param ctx - host context carrying the live agent registry.
 * @param exec - tool execution metadata supplied by the registry.
 * @returns the authenticated caller.
 * @throws when the caller is absent, a teammate, or a stale Agent identity.
 */
function callingRoot(ctx: Context, exec: ToolRunContext): Agent {
  const agent = exec.agent
  if (agent === undefined) {
    throw new HarnessError(`${CONSULT_ADVISOR_TOOL} requires a calling Agent`, 'ADVISOR_TOOL_AGENT_REQUIRED')
  }
  if (agent.session.header.origin === 'subagent') {
    throw new HarnessError(`${CONSULT_ADVISOR_TOOL} is available to the Session root only`, 'ADVISOR_TOOL_ROOT_ONLY')
  }
  if (ctx.agents.get(agent.id) !== agent) {
    throw new HarnessError(`${CONSULT_ADVISOR_TOOL} requires the live calling Agent`, 'ADVISOR_TOOL_STALE_AGENT')
  }
  return agent
}

/**
 * Render one consultation result for the model that asked for it.
 *
 * The answer comes first and unescaped: an advisor writes structured Markdown,
 * and escaping its newlines would flatten the structure the prompt asks it to
 * produce. Everything else is a single trailing line, so a failed consultation
 * still says what went wrong without burying the note under metadata.
 * @param value - the validated tool value.
 * @returns the model-facing text.
 */
export function renderConsultation(value: InferValue<typeof CONSULT_VALUE_SCHEMA>): string {
  const parts: string[] = []
  if (value.advice !== undefined && value.advice.trim() !== '') {
    parts.push(value.advice.trim())
  } else {
    // No advice is a real outcome (no-concerns, a refusal, a failure): the note
    // is the whole answer then, and it must not read as an empty result.
    parts.push(value.note)
  }
  // The note repeats what the advice already implies on success, so it is only
  // repeated when it adds something the caller cannot infer.
  if (value.advice !== undefined && value.advice.trim() !== '') {
    parts.push(`— ${value.note}`)
  }
  const facts = [
    `status: ${value.status}`,
    // The route is spelled `provider/model` and the effort is appended as its own
    // `· high` segment, so the reader can tell which thinking budget produced
    // the advice without the effort being mistaken for part of the model id.
    value.advisor === undefined ? undefined : `advisor: ${value.advisor.name} (${value.advisor.provider}/${value.advisor.model}${
      value.advisor.thinkingEffort === undefined ? '' : ` · ${value.advisor.thinkingEffort}`
    })`,
    value.usage === undefined ? undefined : `tokens: ${value.usage.inputTokens} in / ${value.usage.outputTokens} out`,
    `duration: ${Math.round(value.durationMs / 100) / 10}s`,
  ].filter((fact): fact is string => fact !== undefined)
  parts.push(facts.join(' · '))
  return parts.join('\n\n')
}

/** The canonical tool value for one settled consultation. */
function payload(
  settled: ConsultationResult,
  advisor: ResolvedAdvisor,
  startedAt: number,
): InferValue<typeof CONSULT_VALUE_SCHEMA> {
  return {
    status: settled.outcome,
    advisor: identityOf(advisor),
    ...settled.advice === undefined ? {} : { advice: settled.advice },
    note: settled.note,
    ...settled.usage === undefined ? {} : {
      usage: {
        inputTokens: settled.usage.inputTokens,
        outputTokens: settled.usage.outputTokens,
        ...settled.usage.totalTokens === undefined ? {} : { totalTokens: settled.usage.totalTokens },
      },
    },
    // The runtime measures the consultation itself; this only guards a negative
    // value from a clock that moved backwards.
    durationMs: Math.max(0, Math.round(settled.durationMs > 0 ? settled.durationMs : Date.now() - startedAt)),
  }
}

/** The display identity of one advisor, as the tool reports it. */
function identityOf({ spec, entry }: ResolvedAdvisor): InferValue<typeof ADVISOR_IDENTITY_SCHEMA> {
  const effort = entry.thinkingEffort.trim()
  return {
    id: spec.kind,
    name: spec.label,
    provider: entry.provider,
    model: entry.model,
    ...effort === '' ? {} : { thinkingEffort: effort },
  }
}

/**
 * The default advisor, when one exists, for a refusal that names nobody yet.
 * @param runtime - the advisor runtime.
 * @returns the identity property, or an empty object when no advisor is enabled.
 */
function resolvedIdentity(runtime: AdvisorRuntime): { advisor?: InferValue<typeof ADVISOR_IDENTITY_SCHEMA> } {
  const kind = runtime.enabledKinds()[0]?.kind
  const advisor = kind === undefined ? undefined : runtime.resolve(kind)
  return advisor === undefined ? {} : { advisor: identityOf(advisor) }
}

/** Render the live enabled kinds with their plugin-owned display copy. */
function describeKinds(kinds: readonly AdvisorKindSpec[]): string {
  return kinds.map(spec => `${spec.kind} (${spec.label}): ${spec.description}`).join('; ')
}
/**
 * The completed title for one consultation.
 *
 * It names the advisor and the outcome, because a transcript with several
 * consultations in it has to be scannable: `ok` reads as a plain label, and
 * every other status carries the word that tells the reader not to look for
 * advice that is not there.
 * @param value - the validated tool value.
 * @returns the card title.
 */
function consultationTitle(value: InferValue<typeof CONSULT_VALUE_SCHEMA>): string {
  const who = value.advisor === undefined ? '顾问' : value.advisor.name
  switch (value.status) {
    case 'ok': return `咨询顾问 · ${who}`
    case 'truncated': return `咨询顾问 · ${who} · 建议被截断`
    case 'no-concerns': return `咨询顾问 · ${who} · 无异议`
    case 'timed-out': return `咨询顾问 · ${who} · 超时`
    case 'cancelled': return `咨询顾问 · ${who} · 已取消`
    case 'context-overflow': return `咨询顾问 · ${who} · 上下文超出`
    case 'unavailable': return '咨询顾问 · 不可用'
    case 'disabled': return '咨询顾问 · 未开启'
    case 'rejected': return '咨询顾问 · 已拒绝'
  }
}
