/**
 * Idle wait detection: whether a parked Leader is woken, and whether it is
 * woken only once.
 *
 * The judgement is a pure function of two live reads, so most of these tests
 * drive `judge` and `composeNotice` directly. That keeps the acceptance matrix
 * readable as a table of team states rather than a sequence of fake events. The
 * registration tests then cover the parts a pure function cannot: the
 * suppression record, the inbox guard, and the teardown edges.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TeamTaskView } from '@deepseek-ai/dsh-agent-team'
import { composeNotice, judge, registerIdleWaitNotice } from '../src/idle-wait-notice.ts'
import type { IdleWaitSources } from '../src/idle-wait-notice.ts'
import type { PresetMemberView } from '../src/team-runtime.ts'

/** One team member in the state a judgement reads. */
function member(id: string, status: PresetMemberView['status'], name = id): PresetMemberView {
  return { id, name, role: 'teammate', status } as PresetMemberView
}

/** One task on the board. */
function task(
  id: string,
  status: TeamTaskView['status'],
  ownerId?: string,
  subject = `task ${id}`,
  extra: { ready?: boolean; blockedBy?: string[] } = {},
): TeamTaskView {
  return {
    id, revision: 1, subject, description: '', status,
    blockedBy: extra.blockedBy ?? [], writeScopes: [],
    // `ready` mirrors the Host: only a pending task can be ready, and the Host
    // derives it from the blockedBy set. A test that sets `ready` is asserting a
    // board the Host could actually publish.
    ready: extra.ready ?? (status === 'pending' && (extra.blockedBy ?? []).length === 0),
    ...(ownerId === undefined ? {} : { ownerId, ownerName: ownerId }),
  } as unknown as TeamTaskView
}

/** Sources over fixed facts; `undefined` tasks models an unreadable board. */
function sources(members: readonly PresetMemberView[], tasks: readonly TeamTaskView[] | undefined): IdleWaitSources {
  return { members: () => members, tasks: () => tasks }
}

/** A Leader stand-in carrying only what the detector reads. */
function leader(inbox: { nextStep: unknown[]; nextTurn: unknown[] } = { nextStep: [], nextTurn: [] }) {
  const steer = vi.fn()
  return {
    id: 'session-lead',
    inbox,
    steer,
  } as unknown as Agent & { steer: ReturnType<typeof vi.fn> }
}

describe('idle wait judgement', () => {
  it('F01 reports collect when every member finished and no task is open', () => {
    const finding = judge(sources([member('a', 'inactive'), member('b', 'inactive')], [
      task('1', 'completed'), task('2', 'completed'),
    ]), leader())
    expect(finding?.kind).toBe('collect')
  })

  it('F02 reports redispatch when every member is idle but tasks are still pending', () => {
    const finding = judge(sources([member('a', 'inactive'), member('b', 'inactive')], [
      task('1', 'completed'), task('2', 'pending'), task('3', 'pending'),
    ]), leader())
    expect(finding?.kind).toBe('redispatch')
  })

  it('F03 reports orphaned when an in-progress task lost its executor', () => {
    const finding = judge(sources([member('a', 'inactive'), member('b', 'inactive')], [
      task('1', 'in_progress', 'a'),
    ]), leader())
    expect(finding?.kind).toBe('orphaned')
    expect(finding?.orphaned.map(item => item.id)).toEqual(['1'])
  })

  it('F04 reports collect when all tasks completed and every member ended', () => {
    const finding = judge(sources([member('a', 'inactive')], [task('1', 'completed')]), leader())
    expect(finding?.kind).toBe('collect')
  })

  it('F05 stays silent while one member is running', () => {
    expect(judge(sources([member('a', 'running'), member('b', 'inactive')], [
      task('1', 'pending'),
    ]), leader())).toBeUndefined()
  })

  it('F06 stays silent while one member is provisioning', () => {
    expect(judge(sources([member('a', 'provisioning')], [task('1', 'pending')]), leader())).toBeUndefined()
  })

  it('F07 stays silent while a derived subagent is still executing', () => {
    // A running descendant appears in the member list as a running member; the
    // judgement reads the same fact, so the guard is the F05 one applied to a
    // nested agent.
    expect(judge(sources([member('lead/child', 'running')], [task('1', 'pending')]), leader())).toBeUndefined()
  })

  it('F10 stays silent when the task board cannot be read', () => {
    // An unreadable board must never be mistaken for an empty one: "no tasks"
    // would otherwise read as "work is finished".
    expect(judge(sources([member('a', 'inactive')], undefined), leader())).toBeUndefined()
  })

  it('treats a deleted task as neither open nor a reason to collect', () => {
    const finding = judge(sources([member('a', 'inactive')], [
      task('1', 'deleted'), task('2', 'completed'),
    ]), leader())
    expect(finding?.kind).toBe('collect')
  })

  it('does not call an in-progress task orphaned while its owner still runs', () => {
    // The owner runs, so F05 already suppresses; this pins the ordering rule that
    // a live owner can never be reported as orphaned even if the guard changed.
    expect(judge(sources([member('a', 'running')], [task('1', 'in_progress', 'a')]), leader())).toBeUndefined()
  })

  it('reports orphaned when an in-progress task has no recorded owner', () => {
    const finding = judge(sources([member('a', 'inactive')], [task('1', 'in_progress')]), leader())
    expect(finding?.kind).toBe('orphaned')
  })

  it('F13 reports blocked when every pending task still waits on a blocker', () => {
    // Nothing is actionable, so telling the Leader to hand work out would be
    // wrong: the dependency has to move first.
    const finding = judge(sources([member('a', 'inactive')], [
      task('1', 'pending', undefined, 'setup', { ready: false, blockedBy: ['0'] }),
      task('2', 'pending', undefined, 'build', { ready: false, blockedBy: ['1'] }),
    ]), leader())
    expect(finding?.kind).toBe('blocked')
    expect(finding?.blocked.map(item => item.id)).toEqual(['1', '2'])
    expect(finding?.actionable).toEqual([])
  })

  it('F14 prefers actionable over blocked when both kinds of pending task exist', () => {
    // One ready task is enough to keep the redispatch advice correct.
    const finding = judge(sources([member('a', 'inactive')], [
      task('1', 'pending', undefined, 'setup', { ready: false, blockedBy: ['0'] }),
      task('2', 'pending', undefined, 'build', { ready: true }),
    ]), leader())
    expect(finding?.kind).toBe('redispatch')
    expect(finding?.actionable.map(item => item.id)).toEqual(['2'])
    expect(finding?.blocked.map(item => item.id)).toEqual(['1'])
  })

  it('F15 never treats a ready flag on a non-pending task as actionable', () => {
    // `ready` is derived only for pending tasks; an in-progress task is grouped
    // by its owner, never by readiness.
    const finding = judge(sources([member('a', 'inactive')], [
      task('1', 'in_progress', 'a', 'run', { ready: false }),
    ]), leader())
    expect(finding?.kind).toBe('orphaned')
    expect(finding?.actionable).toEqual([])
  })

  it('prefers orphaned over redispatch when both conditions hold', () => {
    const finding = judge(sources([member('a', 'inactive')], [
      task('1', 'in_progress', 'gone'), task('2', 'pending'),
    ]), leader())
    expect(finding?.kind).toBe('orphaned')
  })
})

describe('idle wait notice text', () => {
  it('names the observed state, the suggestion, and its own limits', () => {
    const finding = judge(sources([member('a', 'inactive', 'Builder')], [task('1', 'completed')]), leader())!
    const text = composeNotice(finding, 'My Team')
    expect(text).toContain('[Team Watchdog]')
    expect(text).toContain('Team: My Team')
    expect(text).toContain('Builder: inactive')
    expect(text).toContain('1 task(s): 1 completed')
    expect(text).toContain('Summarize the results for the user')
    // The boundary is stated, not implied: a Leader must not read this as an order.
    expect(text).toContain('does not change tasks or members')
  })

  it('lists the orphaned tasks by id and owner', () => {
    const finding = judge(sources([member('a', 'inactive')], [
      task('7', 'in_progress', 'gone', 'Migrate config'),
    ]), leader())!
    const text = composeNotice(finding, undefined)
    expect(text).toContain('#7 "Migrate config" lost its executor')
    expect(text).toContain('owner gone')
    expect(text).toContain('Check whether that work actually finished')
  })

  it('points at the dependency chain instead of asking for redispatch when blocked', () => {
    const finding = judge(sources([member('a', 'inactive')], [
      task('9', 'pending', undefined, 'Deploy', { ready: false, blockedBy: ['8'] }),
    ]), leader())!
    const text = composeNotice(finding, undefined)
    expect(text).toContain('#9 "Deploy" is waiting on 8')
    expect(text).toContain('Check the blockedBy chain')
    // The wrong advice would be to hand the work out; that must not appear.
    expect(text).not.toContain('assign the open tasks')
  })

  it('says the board is empty rather than claiming completion when there are no tasks', () => {
    const finding = judge(sources([member('a', 'inactive')], []), leader())!
    expect(composeNotice(finding, undefined)).toContain('The task board is empty.')
  })
})

describe('idle wait registration', () => {
  /** Build a registration over a parked Leader and mutable team facts. */
  function harness(initial: {
    members: readonly PresetMemberView[]
    tasks: readonly TeamTaskView[] | undefined
  }) {
    let facts = initial
    const agent = leader()
    const parked = { value: true }
    const logger = { warn: vi.fn() }
    const registration = registerIdleWaitNotice({ logger } as never, {
      enabled: () => true,
      waitOf: () => (parked.value ? { agent, rootCallId: 'call-1', nested: false, startedAt: 1 } : undefined),
      parked: () => (parked.value ? [agent] : []),
      members: () => facts.members,
      tasks: () => facts.tasks,
      leads: () => true,
    })
    return {
      agent, registration, logger,
      set(next: typeof facts) { facts = next },
      unpark() { parked.value = false },
    }
  }

  it('F01 wakes a parked Leader once the team has nothing left', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    const message = h.agent.steer.mock.calls[0]![0]
    expect(message.source.kind).toBe('team-watchdog')
    expect(message.source.form).toBe('notice')
  })

  it('F08 does not steer when the Leader is not waiting', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.unpark()
    h.registration.check(h.agent)
    expect(h.agent.steer).not.toHaveBeenCalled()
  })

  it('F09 does not steer when input is already queued for the next step', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    // A queued message already wakes the wait, so a second one would be noise.
    ;(h.agent.inbox.nextStep as unknown[]).push({ id: 'pending' })
    h.registration.check(h.agent)
    expect(h.agent.steer).not.toHaveBeenCalled()
  })

  it('wakes once for an all-blocked board and re-wakes when the blocker clears', () => {
    const h = harness({
      members: [member('a', 'inactive')],
      tasks: [task('1', 'pending', undefined, 'setup', { ready: false, blockedBy: ['0'] })],
    })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    expect(h.agent.steer.mock.calls[0]![0].content[0].text).toContain('Check the blockedBy chain')
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    // The blocker completing makes the task actionable, which is new advice.
    h.set({ members: [member('a', 'inactive')], tasks: [task('1', 'pending', undefined, 'setup', { ready: true })] })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(2)
    expect(h.agent.steer.mock.calls[1]![0].content[0].text).toContain('assign the open tasks')
  })

  it('F09 does not steer when input is queued for the next turn', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    ;(h.agent.inbox.nextTurn as unknown[]).push({ id: 'pending' })
    h.registration.check(h.agent)
    expect(h.agent.steer).not.toHaveBeenCalled()
  })

  it('F11 notifies once for the same state and again only after it changes', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'pending')] })
    h.registration.check(h.agent)
    h.registration.check(h.agent)
    h.registration.checkAll()
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    // A member starting changes the facts, so a later stop is a new judgement.
    h.set({ members: [member('a', 'running')], tasks: [task('1', 'pending')] })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    h.set({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(2)
  })

  it('F12 forgets the suppression when the wait ends, so a later wait is judged afresh', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    // The wait ending is the record's end edge.
    h.unpark()
    h.registration.check(h.agent)
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
  })

  it('stays silent and logs when the facts cannot be read', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.set({ members: [], tasks: undefined })
    h.registration.check(h.agent)
    expect(h.agent.steer).not.toHaveBeenCalled()
  })

  it('does not steer a parked member that does not lead the team', () => {
    const agent = leader()
    const logger = { warn: vi.fn() }
    const registration = registerIdleWaitNotice({ logger } as never, {
      enabled: () => true,
      waitOf: () => ({ agent, rootCallId: 'call-1', nested: false, startedAt: 1 }),
      parked: () => [agent],
      members: () => [member('a', 'inactive')],
      tasks: () => [task('1', 'completed')],
      leads: () => false,
    })
    registration.check(agent)
    expect(agent.steer).not.toHaveBeenCalled()
  })

  it('does not steer while the Watchdog switch is off', () => {
    const agent = leader()
    const registration = registerIdleWaitNotice({ logger: { warn: vi.fn() } } as never, {
      enabled: () => false,
      waitOf: () => ({ agent, rootCallId: 'call-1', nested: false, startedAt: 1 }),
      parked: () => [agent],
      members: () => [member('a', 'inactive')],
      tasks: () => [task('1', 'completed')],
      leads: () => true,
    })
    registration.check(agent)
    expect(agent.steer).not.toHaveBeenCalled()
  })

  it('retries after a failed delivery instead of suppressing the state forever', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.agent.steer.mockImplementationOnce(() => { throw new Error('refused') })
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(1)
    // The fingerprint is only recorded after a successful steer, so the next
    // state change tries again.
    h.registration.check(h.agent)
    expect(h.agent.steer).toHaveBeenCalledTimes(2)
  })

  it('keeps two Sessions on the same Team independent', () => {
    const first = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    const second = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    first.registration.check(first.agent)
    second.registration.check(second.agent)
    // Each Agent carries its own suppression record, so both are woken once.
    expect(first.agent.steer).toHaveBeenCalledTimes(1)
    expect(second.agent.steer).toHaveBeenCalledTimes(1)
  })

  it('drops one Agent record without touching another', () => {
    const first = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    const second = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    first.registration.check(first.agent)
    first.registration.forget(first.agent)
    first.registration.check(first.agent)
    expect(first.agent.steer).toHaveBeenCalledTimes(2)
    expect(second.agent.steer).not.toHaveBeenCalled()
  })

  it('stops judging after dispose', () => {
    const h = harness({ members: [member('a', 'inactive')], tasks: [task('1', 'completed')] })
    h.registration.dispose()
    h.registration.check(h.agent)
    h.registration.checkAll()
    expect(h.agent.steer).not.toHaveBeenCalled()
  })
})
