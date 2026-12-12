/**
 * Remember the last Team combination a user chose, and hand it to the next new
 * Session.
 *
 * Two Host facts make this a plugin concern rather than a Host default:
 *
 * - `agentTeams.defaultEnabled` can force Agent Teams ON for every new root
 *   Session, but it cannot say WHICH Team, and it cannot remember "off".
 * - this plugin's `selections` are keyed by `sessionId`, so they describe one
 *   Session each and never carry "the last combination" across Sessions.
 *
 * The remembered value is therefore the pair (Agent Teams mode, selected Team or
 * individually addressed member) that the user last left behind. It is recorded
 * only from an explicit act — the Host appending its own `team/mode` event, or a
 * Session's selection record moving — so merely opening a conversation never
 * rewrites what the next one will start from.
 *
 * The hand-over happens on `agent/created`, before the composer is first drawn
 * and long before the Session's first request: the Host appends `team/mode`
 * through the Agent Teams service (exactly what its own `defaultEnabled` does)
 * and the selection is written through this plugin's settings document, which is
 * what makes that Session's first reconcile apply the Team. Only a Session with
 * no history at all is touched, so a reopened conversation and a draft that
 * already carries a choice keep their own settings.
 * @module dsh-agent-team-presets/last-team-use
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Session } from '@deepseek-ai/dsh-session';
import type { Config } from './config.ts';
/** The remembered-combination store, owned by one plugin activation. */
export interface LastTeamUse {
    /**
     * Give one brand-new Session the remembered switch and selection.
     *
     * A Session with any history, or one that already carries a Team mode or a
     * selection, is left exactly as it is.
     * @param agent - the Agent the Host just created.
     * @param signal - cancellation checked before changing anything.
     */
    inherit(agent: Agent, signal?: AbortSignal): Promise<void>;
    /**
     * Record one Session root's Agent Teams mode as the user just left it.
     * @param session - the Session whose mode event was appended.
     * @param enabled - the mode that event carries.
     */
    observeMode(session: Session, enabled: boolean): void;
    /**
     * Record one Session's advisor consultation gate as the user just left it.
     *
     * The gate is a per-Session list in the configuration, so nothing about it
     * survives into the next Session on its own. Remembering it here is what lets
     * a new conversation start with the same answer the last one ended with,
     * which is the whole point of the reuse setting.
     * @param session - the Session whose gate moved.
     * @param enabled - the gate's new state.
     */
    observeAdvisory(session: Session, enabled: boolean): void;
    /** Release this activation's state. */
    dispose(): void;
}
/**
 * Register the last-Team-use memory on one plugin activation.
 * @param ctx - host context providing settings, projections, and the Agent registry.
 * @param config - live plugin configuration carrying the preference and the selections.
 * @param namespace - this plugin's settings entry id.
 * @returns the memory, whose `dispose` releases it.
 */
export declare function registerLastTeamUse(ctx: Context, config: Config, namespace: string): LastTeamUse;
