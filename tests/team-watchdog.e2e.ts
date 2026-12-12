import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import TeamService from '@deepseek-ai/dsh-agent-team'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk, UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Subagents from '@deepseek-ai/dsh-subagent'
import type { SubagentRunEndInfo, SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as SubagentControl from '@deepseek-ai/dsh-tool-subagent-control'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { apply, inject } from '../src/index.ts'
import { BUILTIN_TEAM_IDS } from '../src/builtin-teams.ts'
import { executeTool } from './fixtures/execute-tool.ts'
import { mountMemberStorage } from './fixtures/member-storage.ts'
import { MockAdapter, textResponse, toolCallResponse } from './fixtures/mock-adapter.ts'
import { disposeRealTeamContext, waitForTeamApplication } from './fixtures/plugin-harness.ts'
import { FixtureSessionQuery } from './fixtures/session-query.ts'
import { slot, team } from './fixtures/team-presets.ts'

const WAIT_TIMEOUT = 5_000
const PROVIDER_FAILURE = { code: 'PI_AI_ERROR', message: 'the checker provider declined the request' } as const
const FAILURE_RESPONSE: StreamChunk[] = [{ type: 'finish', reason: { kind: 'error', failure: PROVIDER_FAILURE } }]
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Hold one provider response so the lead can enter its real tool body first. */
class HeldAdapter extends MockAdapter {
  private readonly gate = Promise.withResolvers<void>()
  started = false

  release(): void {
    this.gate.resolve()
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.started = true
    await this.gate.promise
    yield* super.stream(options)
  }
}

function contentText(content: readonly { type: string; text?: string }[]): string {
  return content.flatMap(block => block.type === 'text' && block.text !== undefined ? [block.text] : []).join('\n')
}

function watchdogDiagnostic(message: UserMessage): unknown {
  const lines = contentText(message.content).split('\n')
  const heading = lines.findIndex(line => line.startsWith('[Team Watchdog]'))
  const json = heading < 0 ? undefined : lines[heading + 1]
  expect(json).toBeDefined()
  return JSON.parse(json!)
}

async function setup(
  watchdogEnabled: boolean,
  memberResponse: StreamChunk[],
  memberContinuation = textResponse('reviewer received the next message'),
) {
  const root = await mkdtemp(join(tmpdir(), 'team-presets-watchdog-'))
  cleanups.push(async () => { await rm(root, { recursive: true, force: true }) })
  const ctx = new Context()
  const memberAdapter = new HeldAdapter([memberResponse, memberContinuation])
  const leadAdapter = new MockAdapter([
    toolCallResponse('watchdog-wait', 'wait_agent', { timeout_ms: 30_000 }),
    textResponse('lead received the failure'),
    textResponse('lead handled another message'),
  ])
  let mounted = false
  cleanups.push(async () => {
    memberAdapter.release()
    if (mounted) {
      for (const agent of ctx.agents.list()) agent.cancel({ kind: 'disposed' })
      await disposeRealTeamContext(ctx)
    } else {
      await ctx.fiber.dispose()
    }
  })

  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(FixtureSessionQuery)
  await mountMemberStorage(ctx, join(root, 'storage'))
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(Subagents, { maxDepth: 2 })
  mounted = true
  await ctx.plugin(TeamService)
  await ctx.plugin(SubagentControl)
  await ctx.plugin(Spawn)
  ctx.llm.registerAdapter(['lead-route'], leadAdapter)
  ctx.llm.registerAdapter(['reviewer-route'], memberAdapter)
  ctx.llm.registerAdapter(['checker-route'], new MockAdapter([FAILURE_RESPONSE]))
  ctx.provide('settings', {
    configure: () => () => {},
    describe: () => [{ ns: 'agent-team-presets', revision: 0 }],
    update: async () => {},
  })

  const definition = team([slot({ name: 'reviewer', provider: 'reviewer-route', model: 'reviewer-model', toolMode: 'all' })], { toolMode: 'all' })
  const config = {
    skillRoot: join(root, 'skills'),
    teams: { get: () => [definition] },
    selections: { get: () => ['lead', 'other-lead'].map(sessionId => ({ sessionId, teamId: definition.id })) },
    seededDefaults: { get: () => [...BUILTIN_TEAM_IDS] },
    freshProvider: 'spawn',
    forkProvider: 'fork',
    watchdogEnabled: { get: () => watchdogEnabled },
  }
  await ctx.plugin(Object.assign((owner: Context) => apply(owner, config), { inject }))
  const lead = await createTeamLead(ctx, 'lead')
  return { ctx, lead, leadAdapter, memberAdapter }
}

async function createTeamLead(ctx: Context, id: string): Promise<Agent> {
  const lead = (await ctx.agents.create({
    sessionId: SessionId(id),
    agentOptions: { provider: 'lead-route', model: 'lead-model' },
  })).agent
  await ctx.agentTeams.setEnabled(lead, true)
  await waitForTeamApplication(ctx, lead)
  expect(ctx.tools.get('wait_agent', lead)).toBeDefined()
  return lead
}

function watchInbox(ctx: Context, agent: Agent): UserMessage[] {
  const inserted: UserMessage[] = []
  ctx.on('session/event', (session, event) => {
    if (session === agent.session && event.type === 'agent/inbox/spliced') inserted.push(...event.data.inserted)
  })
  return inserted
}

async function spawnReviewer(ctx: Context, lead: Agent): Promise<Agent> {
  const created = await executeTool(ctx, {
    callId: ToolCallId('spawn-reviewer'),
    name: 'spawn_team_member',
    arguments: { member: 'reviewer', task: 'Review the diff' },
    agent: lead,
    signal: new AbortController().signal,
  })
  expect(created.isError, contentText(created.content)).toBe(false)
  const id = await ctx.subagents.resolveName(lead, 'reviewer', new AbortController().signal)
  const reviewer = ctx.agents.get(id)
  if (reviewer === undefined) throw new Error('the running reviewer was not registered')
  return reviewer
}

async function enterWait(ctx: Context, lead: Agent) {
  let entered = false
  const results: ToolExecutionResult[] = []
  const offEnter = ctx.on('tools/execute', (exec, next) => {
    const result = next()
    if (exec.agent === lead && exec.name === 'wait_agent') entered = true
    return result
  })
  ctx.on('tools/result', (exec, result) => {
    if (exec.agent === lead && exec.name === 'wait_agent') results.push(result)
    return undefined
  })
  lead.followup(createUserMessage({ content: [{ type: 'text', text: 'Wait for member work' }], source: { kind: 'user' } }))
  await vi.waitFor(() => { expect(entered).toBe(true) }, { timeout: WAIT_TIMEOUT })
  offEnter()
  expect(results).toHaveLength(0)
  expect(lead.inbox.nextStep).toHaveLength(0)
  return results
}

async function expectWaitReturned(results: ToolExecutionResult[]): Promise<void> {
  await vi.waitFor(() => {
    expect(results).toMatchObject([{ isError: false, value: { timedOut: false } }])
  }, { timeout: WAIT_TIMEOUT })
}

describe('Team Watchdog in a real Host', () => {
  it('wakes a waiting lead once when a nested subagent fails with PI_AI_ERROR', async () => {
    const { ctx, lead, leadAdapter, memberAdapter } = await setup(true, textResponse('reviewer finished'))
    const reviewer = await spawnReviewer(ctx, lead)
    const leadInbox = watchInbox(ctx, lead)
    const reviewerInbox = watchInbox(ctx, reviewer)
    const wait = await enterWait(ctx, lead)

    const checker = await ctx.subagents.startActivation({
      provider: 'spawn',
      label: 'Check the diff',
      name: 'checker',
      prompt: [{ type: 'text', text: 'Check the diff' }],
      parent: reviewer,
      signal: new AbortController().signal,
      delivery: 'parent',
      agentOptions: { provider: 'checker-route', model: 'checker-model' },
    })
    expect(checker.name).toBe('reviewer/checker')
    await expect(checker.result).resolves.toMatchObject({ stopReason: 'error' })
    using child = await ctx.sessionQuery.observeSession(checker.childId)
    expect(child.header.parentSession).toBe(reviewer.id)
    expect(child.events).toContainEqual(expect.objectContaining({
      type: 'turn/end', data: expect.objectContaining({ reason: { kind: 'error', error: expect.objectContaining(PROVIDER_FAILURE) } }),
    }))
    expect(reviewerInbox.filter(message => message.source?.kind === 'subagent-settled')).toMatchObject([
      { source: { senderSessionId: checker.childId, stopReason: 'error' } },
    ])

    // The reviewer remains in its provider call, so its own completion notice
    // cannot account for the return from the lead's wait.
    await expectWaitReturned(wait)
    await lead.whenIdle()
    const notices = leadInbox.filter(message => message.source?.kind === 'team-watchdog')
    expect(notices).toHaveLength(1)
    expect(watchdogDiagnostic(notices[0]!)).toMatchObject({
      agent: 'reviewer/checker', sessionId: checker.childId,
      parent: 'reviewer', parentSessionId: reviewer.id,
      captainSessionId: lead.id, relationship: 'descendant',
      failureType: 'error', code: PROVIDER_FAILURE.code,
      description: PROVIDER_FAILURE.message, time: expect.any(String),
    })
    expect(JSON.stringify(leadAdapter.requests[1]?.messages)).toContain(PROVIDER_FAILURE.code)
    expect(leadInbox.some(message => message.source?.kind === 'subagent-settled')).toBe(false)

    memberAdapter.release()
    await vi.waitFor(() => { expect(ctx.agents.get(reviewer.id)).toBeUndefined() }, { timeout: WAIT_TIMEOUT })
    await lead.whenIdle()
    expect(leadInbox.filter(message => message.source?.kind === 'team-watchdog')).toHaveLength(1)
  }, 20_000)

  it.each([true, false])('delivers one native member failure notice when Watchdog is %s', async (enabled) => {
    const { ctx, lead, leadAdapter, memberAdapter } = await setup(enabled, FAILURE_RESPONSE)
    const reviewer = await spawnReviewer(ctx, lead)
    const leadInbox = watchInbox(ctx, lead)
    const wait = await enterWait(ctx, lead)

    memberAdapter.release()
    await expectWaitReturned(wait)
    await lead.whenIdle()
    const notices = leadInbox.filter(message => message.source?.kind !== 'user')
    expect(notices).toMatchObject([
      { source: { kind: 'subagent-settled', senderSessionId: reviewer.id, stopReason: 'error' } },
    ])
    using parent = await ctx.sessionQuery.observeSession(lead.id)
    const delivered = parent.events.flatMap(event => event.type === 'user/message' && event.data.id === notices[0]!.id ? [event.data] : [])
    expect(delivered).toMatchObject([{ source: notices[0]!.source }])
    expect(contentText(delivered[0]!.content)).toContain('failed before it finished')
    if (enabled) {
      expect(watchdogDiagnostic(delivered[0]!)).toMatchObject({
        agent: 'reviewer', sessionId: reviewer.id,
        parent: 'lead', parentSessionId: lead.id, captainSessionId: lead.id,
        relationship: 'direct', failureType: 'error', code: PROVIDER_FAILURE.code,
      })
      expect(JSON.stringify(leadAdapter.requests[1]?.messages)).toContain(PROVIDER_FAILURE.code)
    } else {
      expect(contentText(delivered[0]!.content)).not.toContain('[Team Watchdog]')
      expect(JSON.stringify(leadAdapter.requests[1]?.messages)).not.toContain('[Team Watchdog]')
    }
  }, 20_000)

  it('reports both failed activations of one reviewer Session to its own Team lead', async () => {
    const { ctx, lead, leadAdapter, memberAdapter } = await setup(true, FAILURE_RESPONSE, FAILURE_RESPONSE)
    const otherLead = await createTeamLead(ctx, 'other-lead')
    const leadInbox = watchInbox(ctx, lead)
    const otherInbox = watchInbox(ctx, otherLead)
    const starts: SubagentRunInfo[] = []
    const ends: SubagentRunEndInfo[] = []
    ctx.on('subagent/start', info => { starts.push(info) })
    ctx.on('subagent/end', info => { ends.push(info) })

    const reviewer = await spawnReviewer(ctx, lead)
    const wait = await enterWait(ctx, lead)
    memberAdapter.release()
    await expectWaitReturned(wait)
    await lead.whenIdle()
    expect(ctx.agents.get(reviewer.id)).toBeUndefined()
    expect(ends).toHaveLength(1)

    await ctx.subagents.sendMessage(lead, reviewer.id, [{ type: 'text', text: 'Try the review again' }], {
      signal: new AbortController().signal,
    })
    await vi.waitFor(() => { expect(ends).toHaveLength(2) }, { timeout: WAIT_TIMEOUT })
    await lead.whenIdle()

    expect(starts).toHaveLength(2)
    expect(new Set(starts.map(info => info.runId)).size).toBe(2)
    expect(ends.map(info => info.runId)).toEqual(starts.map(info => info.runId))
    expect(ends).toMatchObject(Array.from({ length: 2 }, () => ({
      id: reviewer.id, parentSessionId: lead.id, stopReason: 'error',
    })))
    expect(memberAdapter.requests.map(request => request.sessionId)).toEqual([reviewer.id, reviewer.id])

    const notices = leadInbox.filter(message => message.source.kind !== 'user')
    expect(notices).toMatchObject(Array.from({ length: 2 }, () => ({
      source: { kind: 'subagent-settled', senderSessionId: reviewer.id, stopReason: 'error' },
    })))
    expect(new Set(notices.map(message => message.id)).size).toBe(2)
    using parent = await ctx.sessionQuery.observeSession(lead.id)
    const noticeIds = new Set(notices.map(message => message.id))
    const delivered = parent.events.flatMap(event => event.type === 'user/message' && noticeIds.has(event.data.id) ? [event.data] : [])
    expect(delivered.map(watchdogDiagnostic)).toMatchObject(Array.from({ length: 2 }, () => ({
      agent: 'reviewer', sessionId: reviewer.id, captainSessionId: lead.id,
      failureType: 'error', code: PROVIDER_FAILURE.code,
    })))
    expect(leadAdapter.requests).toHaveLength(3)
    expect(otherInbox).toEqual([])
  }, 20_000)

  it('reports a failed reviewer whose queued input keeps its activation resident', async () => {
    const { ctx, lead, memberAdapter } = await setup(true, FAILURE_RESPONSE)
    const reviewer = await spawnReviewer(ctx, lead)
    const leadInbox = watchInbox(ctx, lead)
    const ends: SubagentRunEndInfo[] = []
    ctx.on('subagent/end', info => { if (info.id === reviewer.id) ends.push(info) })
    const wait = await enterWait(ctx, lead)
    await vi.waitFor(() => { expect(memberAdapter.started).toBe(true) }, { timeout: WAIT_TIMEOUT })

    const queued = createUserMessage({ content: [{ type: 'text', text: 'Review the tests next' }], source: { kind: 'user' } })
    reviewer.followup(queued)
    memberAdapter.release()
    await expectWaitReturned(wait)
    await lead.whenIdle()

    expect(ends).toHaveLength(0)
    expect(ctx.agents.get(reviewer.id)).toBe(reviewer)
    expect(reviewer.status).toBe('idle')
    expect(reviewer.inbox.nextTurn.map(message => message.id)).toEqual([queued.id])
    const notices = leadInbox.filter(message => message.source.kind !== 'user')
    expect(notices).toMatchObject([{ source: { kind: 'team-watchdog' } }])
    expect(watchdogDiagnostic(notices[0]!)).toMatchObject({
      agent: 'reviewer', sessionId: reviewer.id, captainSessionId: lead.id,
      relationship: 'direct', failureType: 'error', code: PROVIDER_FAILURE.code,
    })
  }, 20_000)

  it.each(['completed', 'aborted'] as const)('does not report %s member work as a failure', async (stopReason) => {
    const { ctx, lead, leadAdapter, memberAdapter } = await setup(true, textResponse('reviewer finished'))
    const reviewer = await spawnReviewer(ctx, lead)
    const leadInbox = watchInbox(ctx, lead)
    const wait = await enterWait(ctx, lead)
    await vi.waitFor(() => { expect(memberAdapter.started).toBe(true) }, { timeout: WAIT_TIMEOUT })

    if (stopReason === 'aborted') {
      ctx.subagents.interrupt(reviewer.id, { kind: 'ancestor', agent: lead })
    }
    memberAdapter.release()
    await expectWaitReturned(wait)
    await lead.whenIdle()
    expect(leadInbox.filter(message => message.source?.kind !== 'user')).toMatchObject([
      { source: { kind: 'subagent-settled', senderSessionId: reviewer.id, stopReason } },
    ])
    expect(leadAdapter.requests).toHaveLength(2)
    expect(JSON.stringify(leadAdapter.requests[1]!.messages)).not.toContain('[Team Watchdog]')
  }, 20_000)
})
