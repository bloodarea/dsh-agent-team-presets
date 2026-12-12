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

/** Routing description shown in the session skill catalog. */
export const ADVISOR_SKILL_DESCRIPTION = '在重要技术方案、复杂架构决策、反复失败或交付前审查时向独立顾问模型索取第二意见；说明何时值得咨询、如何组织问题、如何选择顾问并处理建议。'

/** Extra routing guidance; kept separate from the body so discovery stays short. */
export const ADVISOR_SKILL_WHEN_TO_USE = '当你面对重要技术选择、复杂架构决策、多次尝试仍未解决、存在明显不确定性或风险，或完成重要工作后需要独立审查时；简单、明确、低风险的任务不要使用。'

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

${mode === undefined ? MODE_UNKNOWN : MODE_LINES[mode]}

## 使用时机

**值得咨询：**

- 重要技术方案选择：几个方案各有代价，需要独立视角判断取舍。
- 复杂架构决策：接口边界、数据模型、模块职责怎么切。
- 多次尝试未解决：同一个错误反复出现，或修复一直不收敛。
- 有明显不确定性或风险：需求含糊、可能破坏现有行为、涉及不可逆操作。
- 重要工作完成后需要独立审查：交付前检查是否真的满足了要求。
- 需要从不同角度验证判断：你已经得出结论，想确认自己没有盲点。

**不要咨询：**

- 简单、明确、低风险的任务。不要为了调用而调用，也不要为了显得谨慎而咨询。
- 不要用顾问替代自己的调查。能自己读代码、跑测试、查文档确认的事，先自己确认；顾问看不到这些，只能猜。
- 不要在同一个问题上反复咨询，直到得到你想听的答案。
- 不要在明知答案、只想让顾问背书时咨询；那会浪费一次模型调用，也不会提高质量。

## 调用规范

工具：\`consult_advisor\`

| 参数 | 必填 | 含义 |
|---|---|---|
| \`question\` | 是 | 你要第二意见的具体问题。 |
| \`advisor\` | 否 | 顾问类型（kind）。省略时使用第一个已启用、已配置路由的顾问。 |
| \`focus\` | 否 | 缩小关注范围的提示，例如某个文件、某条需求或某个决策。 |

咨询时**必须**提供：

1. **清晰具体的问题**：问「这个重试策略在并发下会不会重复提交」，而不是「看看我的工作」。
2. **任务背景**：用户要什么、当前做到哪一步。
3. **当前方案**：你打算怎么做，或者已经做了什么。
4. **已知约束**：不能改的文件、必须兼容的行为、工具或时间限制。
5. **已尝试的方案及结果**：试过什么、为什么不行、报错是什么。
6. **需要重点检查的内容**：你最担心哪里出错。

**不要只提交一句缺少上下文的问题。** 顾问只能看到会话记录，问题里没说的它不会知道；它也不会追问。

返回结果怎么看：

- \`ok\`：\`advice\` 是建议正文。
- \`truncated\`：建议被输出上限截断，结尾可能不完整。
- \`no-concerns\`：顾问认为没有需要改的，继续你的方案。
- \`unavailable\` / \`disabled\` / \`rejected\` / \`timed-out\` / \`context-overflow\` / \`cancelled\`：这次没有拿到建议，\`note\` 说明原因。按 note 处理，必要时收窄问题再问一次；不要连续重试到耗尽预算，也不要把顾问失败当成任务失败。

## 顾问选择

当前插件提供、且本次部署可以路由的顾问类型：

${kindSection(kinds)}

- 只有列在上面的类型才存在。**不要编造不存在的专业顾问类型**，也不要假设某个类型一定有专门能力。
- 用 \`advisor\` 参数时写 kind；不确定就省略，使用默认顾问。
- 能否咨询还取决于两层门控：插件的全局开关，以及本次会话的 Advisory 门控。如果你手上没有 \`consult_advisor\` 工具，就说明按需咨询没有对你开放——不要假装咨询，也不要自己编造一个顾问的回答。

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
