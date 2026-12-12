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
  it('states when consulting is worth it and when it is not', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('重要技术方案选择')
    expect(ADVISOR_SKILL_CONTENT).toContain('多次尝试未解决')
    expect(ADVISOR_SKILL_CONTENT).toContain('不要为了调用而调用')
    expect(ADVISOR_SKILL_CONTENT).toContain('不要用顾问替代自己的调查')
  })

  it('explains how to put a question together', () => {
    expect(ADVISOR_SKILL_CONTENT).toContain('清晰具体的问题')
    expect(ADVISOR_SKILL_CONTENT).toContain('任务背景')
    expect(ADVISOR_SKILL_CONTENT).toContain('已尝试的方案及结果')
    expect(ADVISOR_SKILL_CONTENT).toContain('不要只提交一句缺少上下文的问题')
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
    expect(ADVISOR_SKILL_WHEN_TO_USE).toContain('简单、明确、低风险')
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
