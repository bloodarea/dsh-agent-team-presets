/**
 * The two automatic advisor reviews, hung off the Agent loop's own boundaries.
 *
 * A review is a second opinion the Runtime asks for, never work the agent asked
 * for: the advisor holds no tools, returns text, and the main Agent decides what
 * to adopt. Both hooks are therefore written to be invisible when nothing is
 * wrong and harmless when the advisor fails.
 *
 * - `agent/pre-step` (waterfall) is the mid-work review. Once the agent has
 *   taken `ADVISOR_REVIEW_EVERY_STEPS` steps since the last review, the Runtime asks an
 *   advisor and, if it raised something, appends that advice to the messages
 *   this very step admits. The next step the agent takes can already act on it,
 *   and no extra turn is spent.
 * - `agent/turn-stopping` (serial) is the review before delivery. When the agent
 *   believes it is finished, an advisor reads the work and the reply; if it
 *   objects, `agent.steer(...)` keeps the same turn alive for one more step, so
 *   the objection is answered while the agent can still act on it.
 *
 * Both share one rule: an advisor's failure is not the main Agent's failure. A
 * refused, slow, oversized, or cancelled consultation settles as an outcome,
 * is logged, and leaves the turn exactly as it was.
 *
 * @module dsh-agent-team-presets/advisor/review
 */
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'advisor-review': {
            kind: 'advisor-review';
            form: 'notice';
            summary: string;
        };
    }
}
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { AdvisorMode } from '../types.ts';
import type { AdvisorRuntime } from './types.ts';
/** What the review hooks read from the live plugin configuration. */
export interface AdvisorReviewDeps {
    /** The runtime the `consult_advisor` tool shares. */
    readonly runtime: AdvisorRuntime;
    /**
     * Whether the Session's Advisory gate is open right now.
     *
     * Read per trigger, so the composer switch applies without re-registering
     * anything; a gate that cannot be read counts as closed, because a review
     * spends a model call.
     */
    readonly gateOpen: (agent: Agent) => boolean;
    /** How consultation is offered: on demand or automatically. */
    readonly mode: () => AdvisorMode;
}
/**
 * Register both automatic reviews for the plugin lifetime.
 *
 * @param ctx - host context carrying the Agent event bus and the logger.
 * @param deps - the shared runtime and the live configuration readers.
 * @returns the disposer that removes both listeners, for hot reload and teardown.
 */
export declare function registerAdvisorReview(ctx: Context, deps: AdvisorReviewDeps): () => void;
