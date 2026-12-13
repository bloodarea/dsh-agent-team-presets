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
/** The advisor's own answer, when the call carried one. */
interface ConsultValue {
    readonly status: string;
    readonly advisor?: {
        readonly name?: string | undefined;
        readonly model?: string | undefined;
        readonly provider?: string | undefined;
        readonly thinkingEffort?: string | undefined;
    };
    readonly advice?: string;
    readonly note?: string;
    readonly usage?: {
        readonly inputTokens?: number;
        readonly outputTokens?: number;
    };
    readonly durationMs?: number;
}
/**
 * The one-word state a reader needs on the collapsed row.
 *
 * The per-status wording (`timed out`, `context overflow`, `unavailable`, …) is
 * precise but reads as an error dump in a transcript: a reader scanning the
 * conversation only needs to know whether the consultation worked. The precise
 * reason stays inside the card, where the reader has already decided to look.
 *
 * This reads `value.status` rather than the row's own `RowState`, because
 * `RowState` is a styling classification — it maps every unlisted status to
 * `warning` so the row can pick one icon — and `unavailable` therefore shares a
 * state with `no-concerns`. Deriving the word from that would report a failed
 * consultation as a success, which is exactly the contradiction a reader would
 * hit between the row and the card.
 * @param value - the settled call's value, absent while the call is still out.
 * @param running - whether the call is still in flight.
 * @param t - the row's translator.
 * @returns the state word for the collapsed row.
 */
export declare function stateWord(value: ConsultValue | undefined, running: boolean, t: Translate): string;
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
 * The effort levels a route may name, in escalation order.
 *
 * This is the Host's own set: a profile may declare any of these for a model,
 * so the badge has to render every one of them rather than the handful a single
 * provider happens to offer. `off` is a real level — a route that runs without
 * reasoning — not an absent one, so it gets a badge like the rest.
 */
declare const EFFORT_ORDER: readonly ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
/** One effort level as the badge renders it. */
export type EffortLevel = typeof EFFORT_ORDER[number];
/**
 * Map a stored effort to a level this badge can draw.
 *
 * The Host reports the effort as free text, so an unrecognised value must still
 * render as something: it falls back to `high`, which is the middle of the
 * scale rather than an extreme, so a wrong guess cannot read as "maximum".
 * @param effort - the effort text from the route.
 * @returns the level to draw, or undefined when the route names no effort.
 */
export declare function effortLevelOf(effort: string | undefined): EffortLevel | undefined;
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
