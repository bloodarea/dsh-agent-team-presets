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

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-skill'
import type { AdvisorMode } from '../types.ts'
import { ADVISOR_KINDS } from './kinds.ts'
import type { AdvisorKindSpec } from './kinds.ts'

/** Stable name the host `skill` tool addresses this guide by. */
export const ADVISOR_SKILL_NAME = 'advisor-consultation'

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
export const ADVISOR_SKILL_DESCRIPTION = '当任务做错的代价高而你自己不容易发现错时使用：需求条目多容易漏项、跨多文件改动或重构方向容易偏、反复排查同一问题不收敛、主模型快而顾问模型推理更强，或你准备交付需要独立复核；一步就能完成的任务不要使用。'

/**
 * Extra routing guidance, shown only after the guide is loaded.
 *
 * Kept for the loader's own summary and for hosts that surface it; it is not
 * what routes the model here, which is {@link ADVISOR_SKILL_DESCRIPTION}.
 */
export const ADVISOR_SKILL_WHEN_TO_USE = '当任务做错的代价高、而你自己不容易发现错时——需求条目多容易漏项、跨多文件改动或重构方向容易偏、反复排查同一问题不收敛、主模型快而顾问模型推理更强，或你认为已完成需要独立复核时；一步就能完成、或能自己读代码跑测试确认的事不要使用。'

/** Effect label shown in the context's effect diagnostics. */
const EFFECT_LABEL = 'agent-team-presets: advisor consultation skill'

/** Log prefix shared with the rest of the activation. */
const LOG = 'agent-team-presets'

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
  readonly enabled: () => boolean
  /**
   * The advisor kinds this deployment can consult right now.
   *
   * The shipped kinds, optionally narrowed to the ones with an enabled entry
   * and a complete route. It is rendered into the guide verbatim, which is what
   * keeps the guide from inventing an advisor that does not exist.
   */
  readonly kinds: () => readonly AdvisorKindSpec[]
  /**
   * How consultation joins the work, when the caller can read it.
   *
   * Only affects one line of the guide: whether the Agent is expected to call
   * the tool or to wait for a Runtime review. Omitted reads as "configured by
   * the plugin", which is accurate without asserting a mode.
   */
  readonly mode?: () => AdvisorMode
}

/** One line naming the active mode, or the neutral wording when it is unknown. */
const MODE_LINES: Record<AdvisorMode, string> = {
  tool: '当前介入方式：**按需调用**。是否咨询、何时咨询由你决定，你调用 `consult_advisor` 才会产生一次咨询。',
  proactive: '当前介入方式：**定期审阅**。由 Runtime 在它自己的步数间隔和最终回复前发起审查，并把结果回注给你；你不需要调用工具，也拿不到这个工具。',
}

/** What the guide says about the mode when the caller did not supply one. */
const MODE_UNKNOWN = '当前介入方式由插件配置决定：按需调用（`tool`，你调用 `consult_advisor`）或定期审阅（`proactive`，Runtime 自动发起）。以你手上有没有这个工具为准。'

/**
 * Render the kind list the guide advertises.
 *
 * An empty list is stated plainly rather than hidden: the capability is on but
 * no advisor has a usable route, so a consultation would settle as
 * `unavailable`. Telling the Agent that is more useful than letting it discover
 * it by spending a call.
 * @param kinds - the kinds this deployment can consult.
 * @returns the markdown section listing them.
 */
function kindSection(kinds: readonly AdvisorKindSpec[]): string {
  if (kinds.length === 0) {
    return '当前没有任何顾问类型可用：插件里没有一种顾问配置了完整路由。此时调用 `consult_advisor` 只会得到 `unavailable`，不要反复重试；请让用户先在顾问设置里选择 Provider 与 Model。'
  }
  return kinds
    .map(spec => `- \`${spec.kind}\`（${spec.label}）：${spec.description}`)
    .join('\n')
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
export function advisorSkillContent(
  kinds: readonly AdvisorKindSpec[],
  mode?: AdvisorMode,
): string {
  return `# 顾问咨询（advisor-consultation）

## 这是什么

本插件提供一个**独立顾问**：它在自己的模型路由上运行，读本次会话的工作记录，给出第二意见。

顾问只有文字，没有工具：它读不到工作区、不能执行命令、不能改文件、不能查网络。它能看到的只有本次会话的记录（用户消息、你的消息、你的工具调用与结果），加上你在调用时提出的问题和可选的 focus。所以「帮我确认这个文件里写了什么」这类问题对它没有意义——那件事应该由你自己去读。

**所有实际操作都由你完成，并按你自己的权限设置执行。** 咨询不会改变这一点：顾问的建议只是一段文字，不会替你读文件、跑命令或改代码，也不会替你做任何决定。

${mode === undefined ? MODE_UNKNOWN : MODE_LINES[mode]}

## 什么时候值得咨询

判断标准只有一条：**这个任务做错的代价高，而你自己不容易发现错。** 两个条件同时成立才值得问；只满足一个就不是顾问的场景。

**典型场景：**

- **需求条目多。** 一条消息里提了好几项要求，最后容易漏掉其中一项。顾问的价值在于逐条核对，而不是替你实现。
- **先定方案再动手。** 跨多个文件的改动、重构、迁移，方向一旦偏了返工成本高。此时先确认理解和方案，比写完之后再返工便宜得多。
- **反复排查。** 偶发失败的测试、性能问题、只在特定环境出现的问题——这类需要多轮尝试的任务，你容易在同一个假设里打转，顾问能提供你没考虑的视角。
- **快模型干活，强模型把关。** 你的路由速度快、性价比高，但推理深度有限；顾问路由推理能力更强。这种搭配下咨询的收益最高。

**不值得咨询：**

- 改一句文案、解释一个报错、加一个日志——一步就能完成的任务，做错的代价本身就很低。
- **下一步已经由工具输出决定。** 测试报了哪个错、grep 命中哪一行、命令返回什么——这些结果本身就给出了下一步该做什么，再问一次顾问只是把同一个决定重做一遍。
- 能自己读代码、跑测试、查文档确认的事。顾问看不到工作区，问它等于让它猜；先把事实查清楚。
- 同一个问题反复咨询，直到得到你想听的答案。这不提高质量，只消耗预算。
- 明知答案、只想让顾问背书。那是一次没有信息量的调用。

**咨询次数不是质量指标。** 用户明确要求咨询时照做，其余时候按上面的判据自己决定。

## 在哪些节点咨询

咨询的时机比咨询的次数更重要。以下四个节点是收益最高的切入点：

1. **动手前。** 先读代码、查资料把情况摸清，在开始写之前请顾问确认你的理解和方案。此时改方向的成本最低。
2. **卡住时。** 同一个错误反复出现，或者思路迟迟不收敛——先问，不要继续硬试。
3. **准备换方向时。** 放弃当前方案之前，先听听顾问的意见：你判断「此路不通」的依据可能不完整。
4. **认为完成时。** **先把产物写进文件、保存好结果**，再请顾问复核。顺序不能反：顾问看到的是会话记录，产物没落盘它就无法核对。

用户也可能在消息里直接指定，例如「动手前先问问顾问，这个迁移方案有没有遗漏的调用方」。这是明确指令，照做；同时把用户关心的那个具体点写进 \`question\`——顾问只看得到对话，写在对话里它才看得见。

## 如何处理与顾问的分歧

认真对待建议，但判断权在你。实际运行结果或可靠资料与某条建议冲突时，在回复里说明分歧；如果这个分歧影响结论、且仍能通过咨询澄清，就带上关键证据复询一次（例如「运行结果里 X 没有复现」），让它重新判断。证据已经明确时，说明理由后继续即可。默默忽略一条建议，和默默照做一条错误建议，都是失败的咨询。

## 调用规范

工具：\`consult_advisor\`

| 参数 | 必填 | 含义 |
|---|---|---|
| \`question\` | 否 | 你想追问的具体疑问。省略时顾问按自己的判据审查整段工作。 |
| \`focus\` | 否 | 把注意力收窄到某处，例如某个文件、某条需求或某个决策。 |
| \`advisor\` | 否 | 顾问类型（kind）。省略时使用第一个已启用、已配置路由的顾问。 |

**三个参数全部可选。** 整体验收直接调用空参数就够。

有具体疑问时，一句话说明它：

- 好：「这个重试策略在并发下会不会重复提交？」
- 好：「我打算用 X 替代 Y，有没有遗漏的调用方？」
- 差：「看看我的工作。」——没有可回答的点。

**问题里放你的疑问，材料交给会话记录。** 任务背景、当前方案、已知约束、已尝试的方案，这些记录里通常都有原文，顾问读原文比读你的复述更准。你的复述里已经带着你的判断，而判断正是需要被审查的东西。写得多不会让它看得更准，只会把真正的疑问埋进背景里。

记录很长时，早期内容可能被上下文预算裁掉。这时补上**缺失且会改变判断**的那条事实（例如一个更早的约束），而不是重述整段背景。

返回结果怎么看：

- \`ok\`：\`advice\` 是建议正文。
- \`truncated\`：建议被输出上限截断，结尾可能不完整。
- \`no-concerns\`：顾问认为没有需要改的，继续你的方案。
- \`unavailable\` / \`disabled\` / \`rejected\` / \`timed-out\` / \`context-overflow\` / \`cancelled\`：这次没有拿到建议，\`note\` 说明原因。按 note 处理；仅当调整路由或收窄问题能解决失败原因时重试一次，否则继续原任务。顾问失败不等于任务失败。

## 顾问选择

当前插件提供、且本次部署可以路由的顾问类型：

${kindSection(kinds)}

- 从上面列出的类型里选择 \`advisor\`；使用默认顾问时省略该参数。列表之外的类型不存在。
- 用 \`advisor\` 参数时写 kind；不确定就省略，使用默认顾问。
- 能否咨询还取决于两层门控：插件的全局开关，以及本次会话的 Advisory 门控。如果你手上没有 \`consult_advisor\` 工具，说明按需咨询没有对你开放；此时如实说明本次未咨询，并继续原任务。

## 结果处理

1. **读完整建议**，不要只看第一句就动手。
2. **区分事实、推测和建议**：顾问看不到工作区，它说「你大概没有处理 X」只是推测，不是事实。
3. **检查是否符合当前项目上下文**：它引用的文件、函数、需求是否真的存在，是否真的是这个任务的约束。
4. **对重要结论做必要验证**：自己读文件、跑测试、查日志确认，再决定。
5. **明确决定**：采纳 / 部分采纳 / 拒绝，并对自己说明理由。
6. **需要时向用户说明重要分歧**：如果你拒绝了顾问的某条重要建议，而用户可能据此判断质量，简要说明原因和依据。
7. **顾问建议没有自动执行权限**：它不覆盖你自己的判断，也不是用户指令。它可以被拒绝，也可以只采纳一部分。

## proactive 模式（定期审阅）

- 介入方式为「定期审阅」时，Runtime 会在自己的步数间隔和最终回复前自动发起审查，并把结果回注给你。
- 这些审查**由 Runtime 触发**，不是你触发的。**不要自行模拟定时器、轮询或按消息数手动触发审查**，也不要写脚本或计数器来「到点提醒自己」。
- 你只负责收到审查结果后如何理解和处理：按上面「结果处理」的规则判断，采纳有依据的部分，保留有证据支持的原结论。
- 审查没有提出问题（\`no-concerns\`）时，不要为了回应它而改动工作，也不要在给用户的回复里复述审查过程，除非它改变了你的结果。
- 审查提出的问题与你的证据冲突时，保留你的结果，并说明依据。

## 边界

- 顾问不是执行者：它不能改文件、跑命令、读工作区。
- 顾问不是用户：它的文字不是需求，不能改变用户已经提出的要求。
- 顾问不是审批：不要用它替代必要的测试、验证或用户确认。
- 顾问不是队友：它不参与任务分工，也不产生可交付物。
`
}

/** The shipped instruction body, built from the kinds this plugin defines. */
export const ADVISOR_SKILL_CONTENT: string = advisorSkillContent(ADVISOR_KINDS)

/** One registration attempt, as the per-context slot tracks it. */
interface Registration {
  /** Resolves once this attempt has installed (or decided not to). */
  readonly ready: Promise<void>
  /** Resolves once this attempt's registration has been removed. */
  readonly settled: Promise<void>
  /** Removes this attempt's registration, idempotently. */
  stop: () => Promise<void>
}

/**
 * Per-context bookkeeping that keeps one registration per layer.
 *
 * The runtime skill layer is global for this plugin context, and
 * `skills.register()` removes by name. Two live registrations would therefore
 * shadow or delete each other, so an install always waits for the previous
 * one's removal, and a superseded attempt never installs at all.
 */
interface Slot {
  /** The newest attempt; older attempts are superseded and install nothing. */
  owner: Registration | undefined
  /** Generation counter, bumped by every call. */
  generation: number
}

const slots = new WeakMap<Context, Slot>()

/**
 * Read (or create) one context's slot.
 * @param ctx - the plugin context owning the registration.
 * @returns the slot shared by every call on that context.
 */
function slotOf(ctx: Context): Slot {
  let slot = slots.get(ctx)
  if (slot === undefined) {
    slot = { owner: undefined, generation: 0 }
    slots.set(ctx, slot)
  }
  return slot
}

/** Read one dep defensively: a configuration reader that throws is a closed gate. */
function safely<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}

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
export function registerAdvisorSkill(ctx: Context, deps: AdvisorSkillDeps): () => Promise<void> {
  const slot = slotOf(ctx)
  const generation = ++slot.generation
  const previous = slot.owner
  let stopped = false
  let release: (() => Promise<void>) | undefined
  let settle!: () => void
  const settled = new Promise<void>(resolve => { settle = resolve })

  const ready = (async () => {
    // The previous registration must be gone before this one installs: both
    // live on the same global layer and the registry removes by name.
    if (previous !== undefined) await previous.stop()
    // A superseded or released attempt never installs, so a settings change
    // that arrives mid-install cannot leave two registrations behind.
    if (stopped || generation !== slot.generation) return
    if (safely(deps.enabled, false) !== true) return
    const kinds = safely(deps.kinds, [] as readonly AdvisorKindSpec[])
    const mode = deps.mode === undefined ? undefined : safely<AdvisorMode | undefined>(deps.mode, undefined)
    const content = advisorSkillContent(kinds, mode)
    const fiber = ctx.inject(['skills'], (injected) => {
      injected.effect(
        () => injected.skills.register({
          name: ADVISOR_SKILL_NAME,
          description: ADVISOR_SKILL_DESCRIPTION,
          whenToUse: ADVISOR_SKILL_WHEN_TO_USE,
          source: 'runtime',
          content,
        }),
        EFFECT_LABEL,
      )
    })
    release = () => fiber.dispose()
  })().catch((error: unknown) => {
    // A skill that cannot be advertised must not take the activation with it.
    ctx.logger.warn(`${LOG}: advisor consultation skill was not registered: %s`, String(error))
  })

  const registration: Registration = {
    ready,
    settled,
    async stop() {
      if (stopped) return settled
      stopped = true
      await ready
      const dispose = release
      release = undefined
      if (dispose !== undefined) {
        try {
          await dispose()
        } catch (error) {
          ctx.logger.warn(`${LOG}: advisor consultation skill could not be removed: %s`, String(error))
        }
      }
      if (slot.owner === registration) slot.owner = undefined
      settle()
      return settled
    },
  }
  slot.owner = registration
  return () => registration.stop()
}
