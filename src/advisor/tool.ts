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
import type { InferValue, ToolRunContext } from '@deepseek-ai/dsh-tools'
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

const CONSULT_ADVISOR_DESCRIPTION = 'Ask an independent advisor model for a second opinion on your work. The advisor receives a transcript of this Session — the user\'s own messages, your messages, and your tool calls and their results — plus your question and an optional focus. It holds no tools: it cannot read files, run commands, or change anything, so put in the question whatever it needs to know. It runs on its own model route and returns advice as text; the decision to follow it stays with you. Use it when a requirement is open to interpretation, when an approach is not converging, or before you declare the work done.'

/** The advisor that answered, so the caller knows which route was spent. */
const ADVISOR_IDENTITY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    name: { type: 'string', required: true },
    provider: { type: 'string', required: true },
    model: { type: 'string', required: true },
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
      question: { type: 'string', required: true, description: 'What you want a second opinion on, stated concretely.' },
      focus: { type: 'string', description: 'Optional hint narrowing what part of the Session matters, such as a file, a requirement, or a decision.' },
    },
    output: {
      schema: CONSULT_VALUE_SCHEMA,
      render: (_args: unknown, value: InferValue<typeof CONSULT_VALUE_SCHEMA>): [{ type: 'text'; text: string }] => [
        { type: 'text', text: JSON.stringify(value) },
      ],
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
      const question = args.question.trim()
      if (question === '') {
        return {
          status: 'rejected' as const,
          advisor: identityOf(advisor),
          note: 'The question was empty, so nothing was sent to the advisor. State what you want a second opinion on.',
          durationMs: 0,
        }
      }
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
  return { id: spec.kind, name: spec.label, provider: entry.provider, model: entry.model }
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