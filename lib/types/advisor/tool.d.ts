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
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { InferValue } from '@deepseek-ai/dsh-tools';
import type { AdvisorRuntime } from './types.ts';
/** Tool identity, addressed by presets, tests, and the model. */
export declare const CONSULT_ADVISOR_TOOL = "consult_advisor";
declare const CONSULT_VALUE_SCHEMA: {
    readonly type: "object";
    readonly additionalProperties: false;
    readonly properties: {
        readonly status: {
            readonly type: "string";
            readonly required: true;
            readonly enum: readonly ["ok", "truncated", "no-concerns", "unavailable", "context-overflow", "timed-out", "cancelled", "disabled", "rejected"];
        };
        readonly advisor: {
            readonly type: "object";
            readonly additionalProperties: false;
            readonly properties: {
                readonly id: {
                    readonly type: "string";
                    readonly required: true;
                };
                readonly name: {
                    readonly type: "string";
                    readonly required: true;
                };
                readonly provider: {
                    readonly type: "string";
                    readonly required: true;
                };
                readonly model: {
                    readonly type: "string";
                    readonly required: true;
                };
                /** Thinking effort the consultation ran at; absent when the route sets none. */
                readonly thinkingEffort: {
                    readonly type: "string";
                };
            };
        };
        readonly advice: {
            readonly type: "string";
        };
        readonly note: {
            readonly type: "string";
            readonly required: true;
        };
        readonly usage: {
            readonly type: "object";
            readonly additionalProperties: false;
            readonly properties: {
                readonly inputTokens: {
                    readonly type: "integer";
                    readonly required: true;
                };
                readonly outputTokens: {
                    readonly type: "integer";
                    readonly required: true;
                };
                readonly totalTokens: {
                    readonly type: "integer";
                };
            };
        };
        readonly durationMs: {
            readonly type: "integer";
            readonly required: true;
        };
    };
};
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
export declare function registerAdvisorTool(ctx: Context, agent: Agent, runtime: AdvisorRuntime, isEnabled: () => boolean): () => void;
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
export declare function renderConsultation(value: InferValue<typeof CONSULT_VALUE_SCHEMA>): string;
export {};
