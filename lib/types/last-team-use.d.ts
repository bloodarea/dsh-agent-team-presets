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
 * The composer records explicit Team, member, and advisor choices with their
 * settings writes. This module records the Host's `team/mode` events and hands
 * the remembered values to new Sessions.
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
