/**
 * The `advisor-consultation` guide: what it says, and when it is advertised.
 *
 * Two behaviours matter beyond the copy. The guide must disappear when the
 * capability is off — a Session that cannot consult should not read how to — and
 * re-registering after a settings change must replace the previous registration
 * rather than stack a second one, because the host skill registry removes by
 * name and two live registrations would shadow each other.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ADVISOR_KINDS, advisorKindOf } from '../src/advisor/kinds.ts'
import type { AdvisorKindSpec } from '../src/advisor/kinds.ts'
import {
  ADVISOR_SKILL_CONTENT,
  ADVISOR_SKILL_DESCRIPTION,
  ADVISOR_SKILL_NAME,
  ADVISOR_SKILL_WHEN_TO_USE,
  advisorSkillContent,
  registerAdvisorSkill,
} from '../src/advisor/skill.ts'
import type { AdvisorMode } from '../src/types.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  vi.restoreAllMocks()
})

/** One registration the fake skill service received. */
interface Registered {
  readonly name: string
  readonly description: string
  readonly whenToUse: string
  readonly source: string
  readonly content: string
  removed: boolean
}

/**
 * A skill service with the one method this plugin calls.
 *
 * `register` returns the disposer the real service returns; it also records
 * every registration so a test can assert both what was installed and that a
 * replaced one was removed.
 */
function fakeSkills() {
  const registered: Registered[] = []
  const service = {
    register(definition: {
      name: string
      description: string
      whenToUse: string
      source: string
      content: string
    }) {
      const entry: Registered = { ...definition, removed: false }
      registered.push(entry)
      return () => {
        entry.removed = true
      }
    },
  }
  return { service, registered }
}

/** Mount one plugin context that provides the fake skill service. */
function mountSkills(): { ctx: Context; registered: Registered[] } {
  const ctx = new Context()
  contexts.push(ctx)
  const { service, registered } = fakeSkills()
  ctx.provide('skills', service)
  return { ctx, registered }
}

/** Let the async registration settle: it awaits the previous removal first. */
async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  }
}

/** The entries still installed, in registration order. */
function live(registered: readonly Registered[]): Registered[] {
  return registered.filter(entry => !entry.removed)
}

describe('advisor consultation skill content', () => {
  it('states the one criterion that decides whether consulting is worth it', () => {
    // An abstract list of topics leaves the model to guess; the guide has to
    // give a judgement it can actually apply to the task in front of it.
    expect(ADVISOR_SKILL_CONTENT).toContain('做错的代价高')
    expect(ADVISOR_SKILL_CONTENT).toContain('不容易发现错')
    expect(ADVISOR_SKILL_CONTENT).toContain('两个条件同时成立才值得问')
  })

  it('names the concrete situations the criterion covers', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('需求条目多')
    expect(ADVISOR_SKILL_CONTENT).toContain('先定方案再动手')
    expect(ADVISOR_SKILL_CONTENT).toContain('反复排查')
    expect(ADVISOR_SKILL_CONTENT).toContain('快模型干活，强模型把关')
  })

  it('names the four moments worth consulting at, and the order that matters', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('动手前')
    expect(ADVISOR_SKILL_CONTENT).toContain('卡住时')
    expect(ADVISOR_SKILL_CONTENT).toContain('准备换方向时')
    expect(ADVISOR_SKILL_CONTENT).toContain('认为完成时')
    // Reviewing before the artifact is saved gives the advisor nothing to check.
    expect(ADVISOR_SKILL_CONTENT).toContain('先把产物写进文件、保存好结果')
  })

  it('keeps the cheap cases out, and says why they are cheap', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('改一句文案')
    expect(ADVISOR_SKILL_CONTENT).toContain('做错的代价本身就很低')
    expect(ADVISOR_SKILL_CONTENT).toContain('能自己读代码、跑测试、查文档确认的事')
  })

  it('tells the agent to disagree out loud instead of quietly ignoring advice', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('说明分歧')
    expect(ADVISOR_SKILL_CONTENT).toContain('默默忽略一条建议')
  })

  it('asks for the doubt itself and keeps the material in the transcript', () => {
    // A question that restates the task, the plan and the constraints is a
    // paraphrase, and the advisor reads the transcript itself. Making the
    // caller write that paraphrase cost tokens and hid the real doubt behind
    // the caller's own framing, which is what turned consultations into
    // boilerplate.
    expect(ADVISOR_SKILL_CONTENT).toContain('这个重试策略在并发下会不会重复提交')
    expect(ADVISOR_SKILL_CONTENT).toContain('问题里放你的疑问，材料交给会话记录')
    expect(ADVISOR_SKILL_CONTENT).toContain('有具体疑问时，一句话说明它')
    expect(ADVISOR_SKILL_CONTENT).toContain('整体验收直接调用空参数就够')
    expect(ADVISOR_SKILL_CONTENT).not.toContain('咨询时**必须**提供')
  })

  it('phrases the guidance positively instead of listing forbidden phrasings', () => {
    // A list of "do not X" puts X in the prompt as a token sequence, and a
    // model that has just read a list of bad phrasings has read those phrasings
    // as prominently as the good ones. The guidance states what to write.
    expect(ADVISOR_SKILL_CONTENT).not.toContain('不要复述任务背景')
    expect(ADVISOR_SKILL_CONTENT).not.toContain('不要为了凑齐要素而扩写问题')
  })

  it('marks every parameter optional', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('**三个参数全部可选。**')
    expect(ADVISOR_SKILL_CONTENT).not.toMatch(/\| `question` \| 是 \|/)
  })

  it('names the tool and its parameters', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('consult_advisor')
    expect(ADVISOR_SKILL_CONTENT).toContain('`question`')
    expect(ADVISOR_SKILL_CONTENT).toContain('`advisor`')
    expect(ADVISOR_SKILL_CONTENT).toContain('`focus`')
  })

  it('tells the agent how to read and judge the advice', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('区分事实、推测和建议')
    expect(ADVISOR_SKILL_CONTENT).toContain('对重要结论做必要验证')
    expect(ADVISOR_SKILL_CONTENT).toContain('顾问建议没有自动执行权限')
    expect(ADVISOR_SKILL_CONTENT).toContain('不覆盖你自己的判断')
  })

  it('forbids the agent from driving proactive reviews itself', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('不要自行模拟定时器、轮询或按消息数手动触发审查')
    expect(ADVISOR_SKILL_CONTENT).toContain('由 Runtime 触发')
  })

  it('states the advisor has no tools and cannot see the workspace', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('没有工具')
    expect(ADVISOR_SKILL_CONTENT).toContain('读不到工作区')
  })

  it('names only the kinds this plugin ships', () => {
    for (const spec of ADVISOR_KINDS) {
      expect(ADVISOR_SKILL_CONTENT).toContain(spec.kind)
      expect(ADVISOR_SKILL_CONTENT).toContain(spec.label)
    }
    // The forward-looking professional kinds are deliberately absent.
    for (const absent of ['后端架构顾问', '前端工程顾问', '3D 建模顾问', '多模态顾问', '漏洞安全顾问']) {
      expect(ADVISOR_SKILL_CONTENT).not.toContain(absent)
    }
  })

  it('keeps discovery copy short enough to route on', () => {
    expect(ADVISOR_SKILL_NAME).toBe('advisor-consultation')
    expect(ADVISOR_SKILL_DESCRIPTION.length).toBeGreaterThan(20)
    expect(ADVISOR_SKILL_DESCRIPTION.length).toBeLessThan(200)
    // Discovery copy has to name the same criterion the body teaches, or the
    // model routes on a different rule than the one it reads after loading.
    expect(ADVISOR_SKILL_WHEN_TO_USE).toContain('代价高')
    expect(ADVISOR_SKILL_WHEN_TO_USE).toContain('不容易发现错')
  })
})

describe('advisor consultation skill content per mode', () => {
  it('tells the agent it calls the tool in tool mode', () => {
    const content = advisorSkillContent(ADVISOR_KINDS, 'tool')
    expect(content).toContain('按需调用')
    expect(content).toContain('你调用 `consult_advisor`')
    expect(content).not.toContain('拿不到这个工具')
  })

  it('tells the agent the runtime triggers reviews in proactive mode', () => {
    const content = advisorSkillContent(ADVISOR_KINDS, 'proactive')
    expect(content).toContain('定期审阅')
    expect(content).toContain('由 Runtime')
    expect(content).toContain('拿不到这个工具')
  })

  it('stays accurate when the mode is unknown', () => {
    const content = advisorSkillContent(ADVISOR_KINDS, undefined)
    expect(content).toContain('以你手上有没有这个工具为准')
  })

  it('renders the kinds it was given, not the shipped list', () => {
    const subset: AdvisorKindSpec[] = []
    const content = advisorSkillContent(subset, 'tool')
    expect(content).toContain('当前没有任何顾问类型可用')
    expect(content).toContain('不要反复重试')
    const only = ADVISOR_KINDS.filter(spec => spec.kind === 'general-text')
    expect(advisorSkillContent(only, 'tool')).toContain('general-text')
  })

  it('treats an empty kind list as a reason not to retry', () => {
    const content = advisorSkillContent([], undefined)
    expect(content).toContain('unavailable')
    expect(content).toContain('Provider')
    expect(content).toContain('Model')
  })
})

describe('advisor consultation skill registration', () => {
  it('installs the guide while the capability is on', async () => {
    const { ctx, registered } = mountSkills()
    registerAdvisorSkill(ctx, { enabled: () => true, kinds: () => ADVISOR_KINDS })
    await settle()
    expect(live(registered)).toHaveLength(1)
    const entry = live(registered)[0] as Registered
    expect(entry.name).toBe(ADVISOR_SKILL_NAME)
    expect(entry.description).toBe(ADVISOR_SKILL_DESCRIPTION)
    expect(entry.whenToUse).toBe(ADVISOR_SKILL_WHEN_TO_USE)
    expect(entry.source).toBe('runtime')
    expect(entry.content).toContain('consult_advisor')
  })

  it('advertises nothing while the capability is off', async () => {
    const { ctx, registered } = mountSkills()
    registerAdvisorSkill(ctx, { enabled: () => false, kinds: () => ADVISOR_KINDS })
    await settle()
    expect(registered).toHaveLength(0)
  })

  it('treats a gate reader that throws as off', async () => {
    const { ctx, registered } = mountSkills()
    registerAdvisorSkill(ctx, {
      enabled: () => { throw new Error('settings unavailable') },
      kinds: () => ADVISOR_KINDS,
    })
    await settle()
    expect(registered).toHaveLength(0)
  })

  it('replaces the previous registration instead of stacking a second one', async () => {
    const { ctx, registered } = mountSkills()
    const deps = { enabled: () => true, kinds: () => ADVISOR_KINDS }
    registerAdvisorSkill(ctx, deps)
    await settle()
    expect(live(registered)).toHaveLength(1)

    // A settings change re-registers: the old entry must be gone, not shadowed.
    registerAdvisorSkill(ctx, deps)
    await settle()
    expect(live(registered)).toHaveLength(1)
    expect(registered).toHaveLength(2)
    expect(registered[0]?.removed).toBe(true)
    expect(registered[1]?.removed).toBe(false)
  })

  it('removes the registration when its disposer runs, and is safe to call twice', async () => {
    const { ctx, registered } = mountSkills()
    const dispose = registerAdvisorSkill(ctx, { enabled: () => true, kinds: () => ADVISOR_KINDS })
    await settle()
    expect(live(registered)).toHaveLength(1)
    await dispose()
    expect(live(registered)).toHaveLength(0)
    await dispose()
    expect(live(registered)).toHaveLength(0)
  })

  it('re-registers with guidance that matches the new mode', async () => {
    const { ctx, registered } = mountSkills()
    let mode: AdvisorMode = 'tool'
    registerAdvisorSkill(ctx, { enabled: () => true, kinds: () => ADVISOR_KINDS, mode: () => mode })
    await settle()
    expect(live(registered)[0]?.content).toContain('按需调用')

    mode = 'proactive'
    registerAdvisorSkill(ctx, { enabled: () => true, kinds: () => ADVISOR_KINDS, mode: () => mode })
    await settle()
    expect(live(registered)).toHaveLength(1)
    expect(live(registered)[0]?.content).toContain('定期审阅')
  })

  it('drops a registration that was superseded before it installed', async () => {
    const { ctx, registered } = mountSkills()
    const deps = { enabled: () => true, kinds: () => ADVISOR_KINDS }
    // Both calls land in the same turn: only the newest may install.
    registerAdvisorSkill(ctx, deps)
    registerAdvisorSkill(ctx, deps)
    await settle()
    expect(live(registered)).toHaveLength(1)
  })

  it('removes the guide when the capability is switched off and re-registered', async () => {
    const { ctx, registered } = mountSkills()
    let enabled = true
    registerAdvisorSkill(ctx, { enabled: () => enabled, kinds: () => ADVISOR_KINDS })
    await settle()
    expect(live(registered)).toHaveLength(1)

    enabled = false
    registerAdvisorSkill(ctx, { enabled: () => enabled, kinds: () => ADVISOR_KINDS })
    await settle()
    // The superseded registration is gone and the new attempt installs nothing.
    expect(live(registered)).toHaveLength(0)
  })

  it('renders the kinds reader at install time', async () => {
    const { ctx, registered } = mountSkills()
    const generalText = advisorKindOf('general-text') as AdvisorKindSpec
    registerAdvisorSkill(ctx, { enabled: () => true, kinds: () => [generalText] })
    await settle()
    expect(live(registered)[0]?.content).toContain('general-text')
  })
})

describe('advisor behaviour boundaries', () => {
  it('says the advisor never acts, so the agent keeps every real operation', () => {
    // The user-facing answer to "will the advisor change my files or run
    // commands?" has to be visible to the agent too, or it may delegate work the
    // advisor physically cannot do and then report success.
    expect(ADVISOR_SKILL_CONTENT).toContain('所有实际操作都由你完成')
    expect(ADVISOR_SKILL_CONTENT).toContain('不能执行命令、不能改文件')
    expect(ADVISOR_SKILL_CONTENT).toContain('不会替你读文件、跑命令或改代码')
  })

  it('treats a decided next step as a reason not to consult', () => {
    // Without this the guide only lists task shapes, and a task whose next move
    // a tool result already settled still looks like a candidate.
    expect(ADVISOR_SKILL_CONTENT).toContain('下一步已经由工具输出决定')
    expect(ADVISOR_SKILL_CONTENT).toContain('把同一个决定重做一遍')
  })

  it('does not let the count of consultations stand in for quality', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('不要因为「没咨询过」而咨询')
    expect(ADVISOR_SKILL_CONTENT).toContain('咨询次数不是质量指标')
  })
})
