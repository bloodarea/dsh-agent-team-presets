/** Current-session Advisory gate. Model routes live on the plugin settings page. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { TeamPresetsInjected } from './team-presets-controller.ts';
import type { NS } from './locales.ts';
/** The Session gate this row reads and writes. */
export interface AdvisoryModeToggleInjected {
    /** Switch consultation for this Session; return failure text or null on success. */
    requestAdvisoryEnabled: (enabled: boolean) => Promise<string | null>;
}
/** Full props of the model-menu Advisory switch. */
export type AdvisoryModeToggleProps = PropsRuntime<'conversation.input.model.options'> & PropsLocale<typeof NS> & InjectFace<TeamPresetsInjected> & AdvisoryModeToggleInjected;
/**
 * Render the per-Session gate.
 *
 * This is the runtime switch for one Session, not a configuration surface: the
 * advisor's route and the deployment-wide gate belong to the plugin settings
 * page, and duplicating either here would let the two disagree. The switch is
 * therefore the only control, and it is disabled while the deployment gate is
 * off — a Session cannot widen what the deployment closed.
 */
export declare function AdvisoryModeToggle(props: AdvisoryModeToggleProps): import("react").JSX.Element;
