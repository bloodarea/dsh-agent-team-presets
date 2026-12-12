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
import type { AdvisorRuntime } from './types.ts';
/** Tool identity, addressed by presets, tests, and the model. */
export declare const CONSULT_ADVISOR_TOOL = "consult_advisor";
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
