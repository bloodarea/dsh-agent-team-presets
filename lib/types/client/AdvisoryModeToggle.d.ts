/**
 * Current-session Advisory gate, as the model menu's summary row plus its pane.
 *
 * The menu is two-level since DSH 0.3: `conversation.input.model.options` holds
 * navigable rows and each row with settings opens a `conversation.input.model.pane`.
 * A bare switch in the options list would be the one control in that menu that
 * does not behave like a row, so this mirrors the official Agent-teamwork entry:
 * a summary row showing the current state and a chevron, and a pane holding the
 * switch plus its explanation.
 */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { TeamPresetsInjected } from './team-presets-controller.ts';
import type { NS } from './locales.ts';
/** Registration key of this pane, also the summary row's `data-model-menu-pane`. */
export declare const ADVISORY_PANE_KEY = "agent-team-presets-advisory";
/** The Session gate this pane reads and writes. */
export interface AdvisoryModeToggleInjected {
    /** Switch consultation for this Session; return failure text or null on success. */
    requestAdvisoryEnabled: (enabled: boolean) => Promise<string | null>;
}
/** Full props of the model-menu Advisory summary row. */
export type AdvisoryModeToggleProps = PropsRuntime<'conversation.input.model.options'> & PropsLocale<typeof NS> & InjectFace<TeamPresetsInjected> & AdvisoryModeToggleInjected;
/** Full props of the model-menu Advisory pane. */
export type AdvisoryModePaneProps = PropsRuntime<'conversation.input.model.pane'> & PropsLocale<typeof NS> & InjectFace<TeamPresetsInjected> & AdvisoryModeToggleInjected;
/**
 * Render the state of this Session's Advisory gate and open its pane.
 *
 * The row is the only control in the root menu: it never changes the gate
 * itself, which keeps a single place (the pane) where the switch lives and
 * where the explanation is visible next to it.
 * @param props - Session state, menu navigation, and locale.
 * @returns the summary row, or null on a child Session.
 */
export declare function AdvisoryModeToggle(props: AdvisoryModeToggleProps): import("react").JSX.Element | null;
/**
 * Render the per-Session gate switch and its explanation.
 *
 * This is the runtime switch for one Session, not a configuration surface: the
 * advisor's route and the deployment-wide gate belong to the plugin settings
 * page, and duplicating either here would let the two disagree. The switch is
 * therefore the only control, and it is disabled while the deployment gate is
 * off — a Session cannot widen what the deployment closed.
 * @param props - Session state, the gate writer, and locale.
 * @returns the pane content, or null on a child Session.
 */
export declare function AdvisoryModePane(props: AdvisoryModePaneProps): import("react").JSX.Element | null;
