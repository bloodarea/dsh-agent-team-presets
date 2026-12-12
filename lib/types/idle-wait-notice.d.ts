/**
 * Decide whether a parked Team Leader has nothing left to wait for, and wake it.
 *
 * A Leader waits with `wait_agent`, which settles only when new input reaches
 * its own next step. Every other fact about the team — a member finishing, a
 * member going idle, a subagent ending its lifecycle — is invisible to that
 * wait, so a Leader whose team has already stopped can stay parked until its
 * timeout expires. This module turns those facts into the one thing the wait
 * does observe: a steered next-step message.
 *
 * The judgement is deliberately conservative. "No member is running" is not the
 * same claim as "the work is done", so every decision also reads the Team task
 * board and only reports the cases it can state plainly. When a fact cannot be
 * read the answer is to stay silent and log, because a wrong wake-up costs the
 * Leader a turn and a false claim about the team.
 *
 * Nothing here schedules, retries, or mutates: the notification names what was
 * observed and leaves every decision to the Leader.
 *
 * @module dsh-agent-team-presets/idle-wait-notice
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { TeamTaskView } from '@deepseek-ai/dsh-agent-team';
import type { WaitCall } from './idle-wait.ts';
import type { PresetMemberView } from './team-runtime.ts';
/** What the notification is asking the Leader to reconsider. */
export type IdleCase = 'collect' | 'redispatch' | 'orphaned' | 'blocked';
/** The facts one judgement rests on, kept so the notice can quote them. */
export interface IdleFinding {
    readonly kind: IdleCase;
    readonly members: readonly PresetMemberView[];
    readonly tasks: readonly TeamTaskView[];
    /** Tasks still in progress whose owner is no longer running. */
    readonly orphaned: readonly TeamTaskView[];
    /** Pending tasks whose own dependencies are satisfied, so they can be handed out now. */
    readonly actionable: readonly TeamTaskView[];
    /** Pending tasks still waiting on their `blockedBy` set. */
    readonly blocked: readonly TeamTaskView[];
    /** A stable digest of the facts, used to notify once per distinct state. */
    readonly fingerprint: string;
}
/** The live team facts a judgement needs, read fresh on every check. */
export interface IdleWaitSources {
    /** Members of the Team the Leader currently leads. */
    readonly members: (leader: Agent) => readonly PresetMemberView[];
    /** Current tasks, or undefined when the board cannot be read. */
    readonly tasks: (leader: Agent) => readonly TeamTaskView[] | undefined;
}
/** Options for the idle wait detector. */
export interface IdleWaitNoticeOptions extends IdleWaitSources {
    readonly enabled: () => boolean;
    /** The wait observer that reports parked Leaders. */
    readonly waitOf: (agent: Agent) => WaitCall | undefined;
    /** Every Agent currently parked on `wait_agent`. */
    readonly parked: () => readonly Agent[];
    /**
     * Whether this Agent leads the Team the plugin applied.
     *
     * Only a Leader is woken: a member parked on `wait_agent` has its own captain
     * to answer to, and steering it would put two schedulers on one team.
     */
    readonly leads: (agent: Agent) => boolean;
}
/**
 * Judge one parked Leader's team.
 *
 * Returns undefined whenever the honest answer is "do not intervene": work is
 * still moving, the board cannot be read, or the state does not match any case
 * this detector can state without guessing.
 * @param sources - the live readers for members and tasks.
 * @param leader - the parked Leader.
 * @returns the finding, or undefined when no wake-up is justified.
 */
export declare function judge(sources: IdleWaitSources, leader: Agent): IdleFinding | undefined;
/**
 * Compose the wake-up message.
 *
 * The text states what was observed and what the Leader may want to do, in that
 * order, and ends by naming its own limits. A Leader that treats this as an
 * instruction would hand its scheduling authority to a monitor, which is the
 * one thing this detector must not take.
 * @param finding - the judged state.
 * @param teamName - the Team's display name, when known.
 * @returns the message to steer.
 */
export declare function composeNotice(finding: IdleFinding, teamName: string | undefined): string;
/**
 * Wake parked Leaders whose team has stopped making progress.
 *
 * Each Leader is judged at most once per distinct team state. The record is
 * cleared the moment that Leader's wait ends, so a later wait — after new work
 * started, or after the Leader acted on the notice — is judged again from
 * scratch instead of inheriting a stale decision.
 * @param ctx - the plugin context carrying the logger.
 * @param options - the live readers, the wait observer, and the enable switch.
 * @returns the check entry point and a disposer.
 */
export declare function registerIdleWaitNotice(ctx: Context, options: IdleWaitNoticeOptions): {
    /** Re-judge one Agent. Safe to call for every state change. */
    check(agent: Agent): void;
    /** Re-judge every currently parked Leader. */
    checkAll(): void;
    /** Drop one Agent's record, for teardown and Agent disposal. */
    forget(agent: Agent): void;
    dispose(): void;
};
