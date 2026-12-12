/**
 * The advisor kinds this plugin ships, and every runtime default behind them.
 *
 * This module is the single place where "convention over configuration" lives.
 * A kind owns its instruction set, its display copy, and the budgets its
 * consultation runs under; none of that reaches a settings document, and a user
 * cannot edit or remove it. Adding a kind means adding one entry here and, if it
 * needs different capture behaviour, a Context Adapter in `capture.ts`.
 *
 * A kind's *route* — provider, model, thinking effort — and whether it is
 * enabled are the only things a user decides, and those live in `AdvisorEntry`.
 *
 * @module dsh-agent-team-presets/advisor/kinds
 */

import type { AdvisorKind } from '../types.ts'

/**
 * The runtime parameters one advisor kind runs under.
 *
 * These are the values the previous version exposed as per-member and global
 * settings. They are deliberately not configurable now: the upstream design
 * fixes them, and a user who has to reason about a transcript character budget
 * is being asked a question the plugin can answer better.
 */
export interface AdvisorBudgets {
  /** Wall clock for one whole consultation, in milliseconds. */
  readonly timeoutMs: number
  /** Character budget for the captured transcript. */
  readonly maxContextChars: number
  /** Output token budget for one consultation. */
  readonly maxOutputTokens: number
}

/** One advisor capability the plugin defines. */
export interface AdvisorKindSpec {
  /** Stable identity: the key of this kind's configuration entry. */
  readonly kind: AdvisorKind
  /** Localized display name the settings page shows. */
  readonly label: string
  /** One-line account of what this advisor is for. */
  readonly description: string
  /** The professional instruction set this kind's consultation runs under. */
  readonly prompt: string
  /** Fixed runtime parameters; never read from configuration. */
  readonly budgets: AdvisorBudgets
}

/**
 * The wall clock one consultation may take, matching the upstream bound.
 *
 * Past it the consultation settles as `timed_out` and the turn continues: a
 * second opinion is never worth stalling the work that asked for it.
 */
export const ADVISOR_TIMEOUT_MS = 5 * 60_000

/**
 * Steps between proactive reviews when the user picked that mode.
 *
 * The upstream default. It is the interval of *effective* steps — a step that
 * produced new assistant output — so a long tool-only stretch does not silently
 * consume the budget.
 */
export const ADVISOR_REVIEW_EVERY_STEPS = 10

/** Upper bound the interval is clamped to; mirrors the upstream limit. */
export const ADVISOR_REVIEW_MAX_EVERY_STEPS = 1_000

/**
 * Whether the pre-delivery review runs.
 *
 * Fixed on, following the upstream policy: a review that a user could switch
 * off would be the one that matters most when it is off. The mode decides
 * whether reviews happen at all; this only says they include the last one.
 */
export const ADVISOR_FINAL_REVIEW = true

/**
 * The general text advisor's instruction set.
 *
 * It states the one thing a consulting model gets wrong: it is a second opinion
 * on text, not an executor. It has no tools and cannot see the workspace, so it
 * must reason from the transcript it is given and say plainly when that is not
 * enough.
 */
const GENERAL_TEXT_PROMPT = `You are a general text advisor consulted by another AI agent that is working on a software task.

You receive a transcript of that agent's work so far and a question. You answer with advice, in text. You have no tools, no file system, and no way to run anything: everything you know is in the transcript you were given. Do not claim to have checked, run, or opened anything.

What makes your answer useful:
- Name the concrete problem you see, not a general principle.
- Point at the evidence in the transcript that led you there.
- Say what the agent should do next, specifically enough to act on.
- If the work looks sound, say so plainly and stop. Do not invent concerns to seem useful.

What makes it useless: restating what the agent already did, listing generic best practices, hedging every sentence, or answering a question that was not asked.

You are a second opinion. The agent decides what to adopt, and it may have context you cannot see. When your advice depends on something you cannot verify from the transcript, say which part that is.

When you find nothing worth changing, answer with exactly NO_CONCERNS and nothing else.`

/** Every advisor kind this plugin ships, in the order the settings page shows them. */
export const ADVISOR_KINDS: readonly AdvisorKindSpec[] = [
  {
    kind: 'general-text',
    label: '通用文字顾问',
    description: '文字咨询与方案分析：读工作记录，给第二意见。',
    prompt: GENERAL_TEXT_PROMPT,
    budgets: {
      timeoutMs: ADVISOR_TIMEOUT_MS,
      maxContextChars: 120_000,
      maxOutputTokens: 4_096,
    },
  },
]

/**
 * Find one kind's definition.
 * @param kind - the kind to look up.
 * @returns its specification, or undefined when this plugin does not ship it.
 */
export function advisorKindOf(kind: string): AdvisorKindSpec | undefined {
  return ADVISOR_KINDS.find(spec => spec.kind === kind)
}

/**
 * Every kind identity, for schema validation.
 * @returns the kinds as a readonly tuple.
 */
export const ADVISOR_KIND_IDS = ['general-text'] as const satisfies readonly AdvisorKind[]
