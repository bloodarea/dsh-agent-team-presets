/**
 * The transcript row for one `consult_advisor` call.
 *
 * A consultation is the one tool call in a Session whose whole point is that it
 * takes a while: the advisor runs on its own route, and the main Agent is
 * blocked until it answers. The generic tool row says nothing useful during that
 * wait, so this row states what is happening and how long it has been happening.
 *
 * Two states, matching the two the user actually experiences:
 *
 * - **Running.** A shimmering `咨询顾问 · <advisor>` line, with the elapsed time
 *   and the one-minute-plus hint the user needs to know the wait is bounded and
 *   can be interrupted. The clock is this component's own: the call-time
 *   presenter is a pure function of the arguments and cannot read a clock, and a
 *   replayed session log must not show a stale duration, so elapsed time is
 *   measured from this row's own mount.
 * - **Settled.** The same line with a tick or a warning, and the advice itself
 *   in an expandable body. The advice is Markdown and is rendered as such,
 *   because the advisor is asked to answer in a three-part structure and
 *   escaping it into one line would throw that structure away.
 *
 * Styling reuses the host's own tokens and the row geometry its Skill row uses,
 * so the card sits in the transcript like any first-party tool row.
 *
 * @module dsh-agent-team-presets/client/AdvisorToolRow
 */
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client';
import type { TeamPresetsLocaleKey } from './locales.ts';
type Translate = (key: TeamPresetsLocaleKey) => string;
/** Props of the registered row: the keyed toolview payload plus this plugin's locale seat. */
export type AdvisorToolRowProps = ToolCallViewProps & {
    readonly t: Translate;
};
/** Whole seconds, never negative: a clock that moved backwards must not print `-3s`. */
export declare function secondsSince(startedAt: number, now: number): number;
/** `38 秒` / `4 分 12 秒`, in the units a waiting reader thinks in. */
export declare function durationText(seconds: number, t: Translate): string;
/** One advisor route, as the advice header shows it. */
export interface AdvisorRoute {
    readonly provider: string;
    readonly model: string;
    readonly effort?: string;
}
/**
 * Read the advisor's route from the consultation identity.
 *
 * The structured fields are authoritative: the Host reports provider, model,
 * and effort separately, and a model id may itself contain slashes
 * (`codex/gpt-6.2-sol`), so splitting a joined string would have to guess where
 * the model ends. The joined `provider/model` form is still read as a fallback
 * for a record written before the effort was reported separately.
 * @param advisor - the identity from the consultation value.
 * @returns the route to display; absent when nothing identifies a model.
 */
export declare function routeParts(advisor: {
    readonly provider?: string | undefined;
    readonly model?: string | undefined;
    readonly thinkingEffort?: string | undefined;
} | undefined): AdvisorRoute | undefined;
/**
 * Render one `consult_advisor` call.
 * @param props - keyed toolview payload plus this plugin's locale seat.
 * @returns the pending or settled advisor row.
 */
export declare function AdvisorToolRow(props: AdvisorToolRowProps): import("react").JSX.Element;
/** The slot key this row claims; a typo here would silently never render. */
export declare const ADVISOR_TOOLVIEW_KEY = "consult_advisor";
/** The locale namespace the row's strings live in. */
export declare const ADVISOR_TOOLVIEW_LOCALE = "settings.agentTeamPresets";
export {};
