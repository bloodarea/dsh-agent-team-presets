/**
 * Observe the Team Leader's `wait_agent` calls so a caller can re-judge team
 * state while it waits.
 *
 * `wait_agent` is a leaf tool with no callback surface of its own, so the only
 * honest place to learn that a Leader is parked is the tool dispatch pipeline.
 * `tools/execute` is an around-dispatch waterfall, which means this module can
 * report the start and end edges without touching the call: the execution is
 * read, never written, and `next()` is awaited and returned unchanged. A
 * wrapper that changed the call or its result would be a second implementation
 * of waiting rather than an observer of it.
 *
 * One Agent may hold several waits at once, because a `run_code` program can
 * dispatch `wait_agent` from inside the model call that started it. Every live
 * call is therefore kept under its own root call id, and the Agent's newest one
 * is what callers see. The end edge always reports `undefined` for the call
 * that stopped, so a listener that needs the Agent's authoritative state reads
 * `waitOf(agent)` instead of trusting the argument.
 *
 * @module dsh-agent-team-presets/idle-wait
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ToolCallId } from '@deepseek-ai/dsh-llm';
/** One live `wait_agent` call, keyed by the Agent that made it. */
export interface WaitCall {
    readonly agent: Agent;
    readonly rootCallId: ToolCallId;
    /** True when the call runs inside a composite tool such as `run_code`. */
    readonly nested: boolean;
    readonly startedAt: number;
}
/** Observe `wait_agent` calls and report transitions to the caller. */
export declare function registerWaitObserver(ctx: Context, options: {
    /** Called when a wait starts, ends, or when relevant team state may have changed. */
    readonly onChange: (call: WaitCall | undefined, agent: Agent) => void;
}): {
    /** The live wait for one Agent, if any. */
    waitOf(agent: Agent): WaitCall | undefined;
    /** Every Agent currently waiting. */
    readonly waiting: readonly WaitCall[];
    dispose(): void;
};
