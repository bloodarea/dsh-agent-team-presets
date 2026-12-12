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
        advisor: true;
    }
}
import type { Context } from '@deepseek-ai/cordis';
import type { AdvisorEntry, AdvisorKind } from '../types.ts';
import type { AdvisorRuntime } from './types.ts';
/**
 * The live configuration one advisor runtime reads.
 *
 * Narrowed to the fields a consultation uses, so a full plugin `Config` is
 * accepted as it is while a test can supply exactly these references.
 */
export interface AdvisorConfig {
    readonly advisors: {
        get(): Partial<Record<AdvisorKind, AdvisorEntry>>;
    };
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
export declare function createAdvisorRuntime(ctx: Context, config: AdvisorConfig): AdvisorRuntime;
