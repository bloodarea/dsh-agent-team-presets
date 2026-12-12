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
/**
 * Routing description shown in the session skill catalog.
 *
 * This string is the **only** thing the model sees before it decides to load
 * the guide: the host catalog renders `name` and `description` and nothing else,
 * and it explicitly tells the model not to act on a skill it has not loaded. A
 * description that merely says what the skill is about ("how to decide whether
 * to consult") therefore never fires — the model has no reason to load it. This
 * one states the trigger conditions instead, so a matching task routes here.
 */
export declare const ADVISOR_SKILL_DESCRIPTION = "\u5F53\u4EFB\u52A1\u505A\u9519\u7684\u4EE3\u4EF7\u9AD8\u800C\u4F60\u81EA\u5DF1\u4E0D\u5BB9\u6613\u53D1\u73B0\u9519\u65F6\u4F7F\u7528\uFF1A\u9700\u6C42\u6761\u76EE\u591A\u5BB9\u6613\u6F0F\u9879\u3001\u8DE8\u591A\u6587\u4EF6\u6539\u52A8\u6216\u91CD\u6784\u65B9\u5411\u5BB9\u6613\u504F\u3001\u53CD\u590D\u6392\u67E5\u540C\u4E00\u95EE\u9898\u4E0D\u6536\u655B\u3001\u4E3B\u6A21\u578B\u5FEB\u800C\u987E\u95EE\u6A21\u578B\u63A8\u7406\u66F4\u5F3A\uFF0C\u6216\u4F60\u51C6\u5907\u4EA4\u4ED8\u9700\u8981\u72EC\u7ACB\u590D\u6838\uFF1B\u4E00\u6B65\u5C31\u80FD\u5B8C\u6210\u7684\u4EFB\u52A1\u4E0D\u8981\u4F7F\u7528\u3002";
/**
 * Extra routing guidance, shown only after the guide is loaded.
 *
 * Kept for the loader's own summary and for hosts that surface it; it is not
 * what routes the model here, which is {@link ADVISOR_SKILL_DESCRIPTION}.
 */
export declare const ADVISOR_SKILL_WHEN_TO_USE = "\u5F53\u4EFB\u52A1\u505A\u9519\u7684\u4EE3\u4EF7\u9AD8\u3001\u800C\u4F60\u81EA\u5DF1\u4E0D\u5BB9\u6613\u53D1\u73B0\u9519\u65F6\u2014\u2014\u9700\u6C42\u6761\u76EE\u591A\u5BB9\u6613\u6F0F\u9879\u3001\u8DE8\u591A\u6587\u4EF6\u6539\u52A8\u6216\u91CD\u6784\u65B9\u5411\u5BB9\u6613\u504F\u3001\u53CD\u590D\u6392\u67E5\u540C\u4E00\u95EE\u9898\u4E0D\u6536\u655B\u3001\u4E3B\u6A21\u578B\u5FEB\u800C\u987E\u95EE\u6A21\u578B\u63A8\u7406\u66F4\u5F3A\uFF0C\u6216\u4F60\u8BA4\u4E3A\u5DF2\u5B8C\u6210\u9700\u8981\u72EC\u7ACB\u590D\u6838\u65F6\uFF1B\u4E00\u6B65\u5C31\u80FD\u5B8C\u6210\u3001\u6216\u80FD\u81EA\u5DF1\u8BFB\u4EE3\u7801\u8DD1\u6D4B\u8BD5\u786E\u8BA4\u7684\u4E8B\u4E0D\u8981\u4F7F\u7528\u3002";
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
