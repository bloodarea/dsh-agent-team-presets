/**
 * The plugin's global `advisor-consultation` skill.
 *
 * The advisor runtime gives the main Agent a second opinion it can ask for; it
 * does not tell the Agent *when* asking is worth a model call, how to put the
 * question together, or what to do with the answer. Those are instructions, not
 * code, so they live in a runtime skill that the host `skill` tool loads into
 * any Session — the same global layer as the troubleshooting guide, not a Team
 * Skill and not an Agent-scoped registration.
 *
 * Two rules shape the registration:
 *
 * - The skill is advertised only while the capability is on. A Session that
 *   cannot consult must not read a guide about consulting, or it will look for
 *   a tool that was never installed.
 * - The kind list is rendered from the kinds the deployment can actually route,
 *   so the guide never names an advisor this plugin does not ship. Adding a
 *   kind in `kinds.ts` documents itself here.
 *
 * @module dsh-agent-team-presets/advisor/skill
 */
import type { Context } from '@deepseek-ai/cordis';
import type { AdvisorMode } from '../types.ts';
import type { AdvisorKindSpec } from './kinds.ts';
/** Stable name the host `skill` tool addresses this guide by. */
export declare const ADVISOR_SKILL_NAME = "advisor-consultation";
/** Routing description shown in the session skill catalog. */
export declare const ADVISOR_SKILL_DESCRIPTION = "\u5728\u91CD\u8981\u6280\u672F\u65B9\u6848\u3001\u590D\u6742\u67B6\u6784\u51B3\u7B56\u3001\u53CD\u590D\u5931\u8D25\u6216\u4EA4\u4ED8\u524D\u5BA1\u67E5\u65F6\u5411\u72EC\u7ACB\u987E\u95EE\u6A21\u578B\u7D22\u53D6\u7B2C\u4E8C\u610F\u89C1\uFF1B\u8BF4\u660E\u4F55\u65F6\u503C\u5F97\u54A8\u8BE2\u3001\u5982\u4F55\u7EC4\u7EC7\u95EE\u9898\u3001\u5982\u4F55\u9009\u62E9\u987E\u95EE\u5E76\u5904\u7406\u5EFA\u8BAE\u3002";
/** Extra routing guidance; kept separate from the body so discovery stays short. */
export declare const ADVISOR_SKILL_WHEN_TO_USE = "\u5F53\u4F60\u9762\u5BF9\u91CD\u8981\u6280\u672F\u9009\u62E9\u3001\u590D\u6742\u67B6\u6784\u51B3\u7B56\u3001\u591A\u6B21\u5C1D\u8BD5\u4ECD\u672A\u89E3\u51B3\u3001\u5B58\u5728\u660E\u663E\u4E0D\u786E\u5B9A\u6027\u6216\u98CE\u9669\uFF0C\u6216\u5B8C\u6210\u91CD\u8981\u5DE5\u4F5C\u540E\u9700\u8981\u72EC\u7ACB\u5BA1\u67E5\u65F6\uFF1B\u7B80\u5355\u3001\u660E\u786E\u3001\u4F4E\u98CE\u9669\u7684\u4EFB\u52A1\u4E0D\u8981\u4F7F\u7528\u3002";
/**
 * What one registration reads from the live plugin configuration.
 *
 * Every reader is called when the skill is installed, never captured once, so
 * a caller that re-registers after a settings change gets guidance that matches
 * the capability the Session actually has.
 */
export interface AdvisorSkillDeps {
    /**
     * Whether the advisor capability is switched on for this deployment.
     *
     * The outer gate: while it is off no Session may consult and no review runs,
     * so this skill is not advertised either. A reader that throws counts as off,
     * because advertising a capability that cannot be read is worse than silence.
     */
    readonly enabled: () => boolean;
    /**
     * The advisor kinds this deployment can consult right now.
     *
     * The shipped kinds, optionally narrowed to the ones with an enabled entry
     * and a complete route. It is rendered into the guide verbatim, which is what
     * keeps the guide from inventing an advisor that does not exist.
     */
    readonly kinds: () => readonly AdvisorKindSpec[];
    /**
     * How consultation joins the work, when the caller can read it.
     *
     * Only affects one line of the guide: whether the Agent is expected to call
     * the tool or to wait for a Runtime review. Omitted reads as "configured by
     * the plugin", which is accurate without asserting a mode.
     */
    readonly mode?: () => AdvisorMode;
}
/**
 * Build the instruction body for one set of available advisor kinds.
 *
 * Kept a function rather than a constant so the kind list and the mode line can
 * never drift from what the deployment can do; {@link ADVISOR_SKILL_CONTENT} is
 * the shipped default.
 * @param kinds - the kinds this deployment can consult.
 * @param mode - the active consultation mode, when it is known.
 * @returns the full markdown body the host skill tool loads.
 */
export declare function advisorSkillContent(kinds: readonly AdvisorKindSpec[], mode?: AdvisorMode): string;
/** The shipped instruction body, built from the kinds this plugin defines. */
export declare const ADVISOR_SKILL_CONTENT: string;
/**
 * Register the advisor consultation skill for as long as the capability is on.
 *
 * The guide is installed on the global skill layer, so every Session can load
 * it without a Team, a role assignment, or any Agent scope. It is **not**
 * installed while the advisor is switched off: a Session that cannot consult
 * must not be told how to.
 *
 * Calling this again after the configuration changed replaces the previous
 * registration instead of stacking a second one, which is how the guidance
 * stays consistent with the capability. The returned disposer removes this
 * call's registration and is safe to call twice; it resolves once the layer is
 * clean, so a hot reload can await it.
 *
 * @param ctx - the plugin context whose lifetime owns the registration.
 * @param deps - live readers for the global gate and the available kinds.
 * @returns an async disposer for this registration.
 */
export declare function registerAdvisorSkill(ctx: Context, deps: AdvisorSkillDeps): () => Promise<void>;
