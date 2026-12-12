/**
 * The contract between the advisor runtime, the `consult_advisor` tool, and the
 * Runtime-triggered review hooks.
 *
 * An advisor is an independent second-model consultation instance. It is never
 * a subagent and never a Team member: it holds no tools, owns no Team roster
 * slot, and only accepts and returns text. These types are deliberately narrow
 * so the two callers can be built and tested against the same interface.
 *
 * @module dsh-agent-team-presets/advisor/types
 */
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { AdvisorEntry, AdvisorKind, AdvisorMode } from '../types.ts';
import type { AdvisorKindSpec } from './kinds.ts';
export type { AdvisorEntry, AdvisorKind, AdvisorMode };
/** One plugin-defined capability and its configured model route. */
export interface ResolvedAdvisor {
    readonly spec: AdvisorKindSpec;
    readonly entry: AdvisorEntry;
}
/**
 * How one consultation settled.
 *
 * Every failure mode keeps the main Agent's task alive: the caller turns the
 * outcome into text the main model can read and continue from.
 */
export type AdvisorOutcome =
/** The advisor answered; `advice` holds the text. */
'ok'
/** The advisor answered but hit its output token cap. */
 | 'truncated'
/** The advisor had nothing to add; the review found no concerns. */
 | 'no-concerns'
/** The provider or model failed, or returned an unusable answer. */
 | 'unavailable'
/** The captured context did not fit the model's input budget. */
 | 'context-overflow'
/** The consultation exceeded its wall clock. */
 | 'timed-out'
/** The user or the Runtime cancelled the turn. */
 | 'cancelled';
/** Usage one consultation consumed, kept apart from the main model's accounting. */
export interface AdvisorUsage {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly totalTokens?: number;
}
/** One request to consult an advisor. */
export interface ConsultationRequest {
    /** The Session root whose context is captured and whose gate was checked. */
    readonly agent: Agent;
    /** The plugin-defined advisor capability to consult. */
    readonly kind: AdvisorKind;
    /** What the main Agent wants a second opinion on. */
    readonly question: string;
    /** Optional focus hint narrowing what part of the transcript matters. */
    readonly focus?: string | undefined;
    /** The turn's cancellation signal. */
    readonly signal: AbortSignal;
}
/** The settled result of one consultation. */
export interface ConsultationResult {
    readonly outcome: AdvisorOutcome;
    /** The advisor kind identifier (legacy wire field, never a user-defined member). */
    readonly memberId: string;
    /** The plugin-defined kind label (legacy wire field, never a user-defined name). */
    readonly memberName: string;
    /** The advisor's text, present when `outcome` is `ok` or `truncated`. */
    readonly advice?: string | undefined;
    /** One sentence the main model can act on, present for every outcome. */
    readonly note: string;
    readonly usage?: AdvisorUsage | undefined;
    readonly durationMs: number;
}
/**
 * The advisor runtime the tool and the review hooks share.
 *
 * One instance per plugin mount, not per Session: it is stateless with respect
 * to a consultation, so the same instance serves every Session while each call
 * captures only the Session it was asked about.
 */
export interface AdvisorRuntime {
    /** Whether the deployment-wide advisor capability is switched on. */
    isEnabled(): boolean;
    /** Enabled, completely routed capabilities in registry order, independent of the global gate. */
    enabledKinds(): AdvisorKindSpec[];
    /** Resolve an enabled kind and its complete model route, independently of the global gate. */
    resolve(kind: AdvisorKind): ResolvedAdvisor | undefined;
    /**
     * Run one consultation and settle it, never throwing for an advisor failure.
     * @param request - who to ask, what to ask, and the turn's cancellation signal.
     * @returns the settled result; advisor-side failures become outcomes, not throws.
     */
    consult(request: ConsultationRequest): Promise<ConsultationResult>;
}
