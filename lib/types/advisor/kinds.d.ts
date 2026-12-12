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
import type { AdvisorKind } from '../types.ts';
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
    readonly timeoutMs: number;
    /** Character budget for the captured transcript. */
    readonly maxContextChars: number;
    /** Output token budget for one consultation. */
    readonly maxOutputTokens: number;
}
/** One advisor capability the plugin defines. */
export interface AdvisorKindSpec {
    /** Stable identity: the key of this kind's configuration entry. */
    readonly kind: AdvisorKind;
    /** Localized display name the settings page shows. */
    readonly label: string;
    /** One-line account of what this advisor is for. */
    readonly description: string;
    /** The professional instruction set this kind's consultation runs under. */
    readonly prompt: string;
    /** Fixed runtime parameters; never read from configuration. */
    readonly budgets: AdvisorBudgets;
}
/**
 * The wall clock one consultation may take, matching the upstream bound.
 *
 * Past it the consultation settles as `timed_out` and the turn continues: a
 * second opinion is never worth stalling the work that asked for it.
 */
export declare const ADVISOR_TIMEOUT_MS: number;
/**
 * Steps between proactive reviews when the user picked that mode.
 *
 * The upstream default. It is the interval of *effective* steps — a step that
 * produced new assistant output — so a long tool-only stretch does not silently
 * consume the budget.
 */
export declare const ADVISOR_REVIEW_EVERY_STEPS = 10;
/** Upper bound the interval is clamped to; mirrors the upstream limit. */
export declare const ADVISOR_REVIEW_MAX_EVERY_STEPS = 1000;
/**
 * Whether the pre-delivery review runs.
 *
 * Fixed on, following the upstream policy: a review that a user could switch
 * off would be the one that matters most when it is off. The mode decides
 * whether reviews happen at all; this only says they include the last one.
 */
export declare const ADVISOR_FINAL_REVIEW = true;
/** Every advisor kind this plugin ships, in the order the settings page shows them. */
export declare const ADVISOR_KINDS: readonly AdvisorKindSpec[];
/**
 * Find one kind's definition.
 * @param kind - the kind to look up.
 * @returns its specification, or undefined when this plugin does not ship it.
 */
export declare function advisorKindOf(kind: string): AdvisorKindSpec | undefined;
/**
 * Every kind identity, for schema validation.
 * @returns the kinds as a readonly tuple.
 */
export declare const ADVISOR_KIND_IDS: readonly ["general-text"];
