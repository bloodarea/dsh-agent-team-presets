/**
 * "Reuse the last Team choice": a brand-new Session starts on the Agent Teams
 * switch and Team the user last left behind, while a Session that already has a
 * history or a choice of its own keeps it.
 *
 * These cases compose the real official stack — Agent loop, JSONL persistence,
 * subagents, the real Agent Teams service — plus this plugin, and drive the same
 * edges the Host emits: `agent/created` for a new Session, the Host's own
 * `team/mode` append when the mode changes, and a settings write when a
 * selection moves. The evidence is the projection the Host publishes, this
 * plugin's settings document, and the captain prompt the Session really gets.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from './fixtures/agent-loop-testkit.ts'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import TeamService from '@deepseek-ai/dsh-agent-team'
import { PERSONA_PREFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import { apply, inject } from '../src/index.ts'
import { BUILTIN_TEAM_IDS } from '../src/builtin-teams.ts'
import { Config } from '../src/config.ts'
import type { LastTeamUseRecord, TeamPreset, TeamSelectionRecord } from '../src/types.ts'
import { disposeRealTeamContext, settlePlugin, waitForTeamApplication } from './fixtures/plugin-harness.ts'
import { FixtureSessionQuery } from './fixtures/session-query.ts'
import { MockAdapter, textResponse } from './fixtures/mock-adapter.ts'
import { slot, team } from './fixtures/team-presets.ts'

const contexts: Context[] = []
const temporary: string[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await disposeRealTeamContext(ctx)
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true })
})

/** The settings document this plugin reads and writes. */
interface Document {
  teams: TeamPreset[]
  selections: TeamSelectionRecord[]
  seededDefaults: string[]
  reuseLastSelection: boolean
  lastTeamUse?: LastTeamUseRecord
  advisorySessions?: string[]
}

/** The Agent Teams service, as this plugin uses it. */
interface TeamSurface {
  isEnabled(caller: Agent): boolean
  setEnabled(agent: Agent, enabled: boolean, signal?: AbortSignal): Promise<void>
}

/** One mounted deployment. */
interface Harness {
  readonly ctx: Context
  /** The live settings document, as the plugin wrote it. */
  readonly doc: () => Document
  /** The Agent Teams service the Host composed. */
  readonly teams: TeamSurface
  /** Create one root Session, exactly as the Host does on "new Session". */
  readonly create: (id: string) => Promise<Agent>
  /** Simulate the composer writing the selection list and the remembered choice. */
  readonly select: (rows: TeamSelectionRecord[], lastTeamUse?: LastTeamUseRecord) => void
}

/** One Team whose captain carries a prompt the assertion can recognize. */
function preset(): TeamPreset {
  return {
    ...team([slot({ id: 'role-1', name: 'reviewer', description: 'checks diffs', systemPrompt: '' })], {
      name: 'team-lead', description: 'leads the team', systemPrompt: 'CAPTAIN PROMPT',
    }),
    id: 'team-1',
    name: 'Reuse Team',
    description: 'reuses the last choice',
  }
}

/**
 * Compose the official stack plus this plugin over one in-memory settings
 * document.
 *
 * The document is the single source of truth: `describe` exposes it, `update`
 * applies a revision-fenced patch and emits the same `loader/volatile-update`
 * the Loader emits, and the plugin's volatile references read it back. That is
 * what makes "the plugin remembered X" and "the page wrote Y" comparable facts.
 * @param initial - the document the deployment starts from.
 * @returns the mounted harness.
 */
async function stack(initial: Partial<Document> = {}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'team-presets-reuse-'))
  temporary.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(FixtureSessionQuery)
  await ctx.plugin(AgentLoop)
  await ctx.plugin(Subagents, { maxDepth: 2 })
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  await ctx.plugin(TeamService)

  let document: Document = {
    teams: [preset()],
    selections: [],
    seededDefaults: [...BUILTIN_TEAM_IDS],
    ...initial,
    reuseLastSelection: Config({ reuseLastSelection: initial.reuseLastSelection }).reuseLastSelection.get(),
  }
  let revision = 0
  const namespace = 'agent-team-presets'
  ctx.provide('settings', {
    configure: () => () => {},
    describe: () => [{ ns: namespace, revision, value: document }],
    update: async (ns: string, patch: Partial<Document>, expected?: number) => {
      if (ns !== namespace) throw new Error(`unexpected namespace ${ns}`)
      if (expected !== undefined && expected !== revision) {
        throw new Error(`stale revision ${String(expected)} (document is at ${String(revision)})`)
      }
      document = { ...document, ...patch }
      revision += 1
      ctx.emit('loader/volatile-update', [Object.keys(patch)])
    },
  })

  // The Session's own route, so an inherited Team has something to run on.
  const adapter = new MockAdapter(Array.from({ length: 60 }, () => textResponse('done')), {
    efforts: [{ id: ReasoningEffortId('low'), name: 'Low' }],
    defaultEffort: ReasoningEffortId('low'),
  })
  ctx.llm.registerAdapter(['mock'], adapter)

  const config = {
    teams: { get: () => document.teams },
    selections: { get: () => document.selections },
    reuseLastSelection: { get: () => document.reuseLastSelection },
    lastTeamUse: { get: () => document.lastTeamUse },
    advisorySessions: { get: () => document.advisorySessions ?? [] },
    seededDefaults: { get: () => [...document.seededDefaults] },
    freshProvider: 'spawn',
    forkProvider: 'fork',
    skillRoot: join(root, 'team-skills'),
  }
  await ctx.plugin(Object.assign((owner: Context) => { apply(owner, config) }, { inject }))
  await settlePlugin()

  return {
    ctx,
    doc: () => document,
    teams: ctx.get('agentTeams') as unknown as TeamSurface,
    create: async id => (await ctx.agents.create({
      sessionId: SessionId(id),
      agentOptions: { provider: 'mock', model: 'lead-model' },
    })).agent,
    select: (rows, lastTeamUse) => {
      // The composer writes both fields in ONE settings write, exactly as the
      // real client does; a preference-only write is not a shape it can produce.
      document = { ...document, selections: rows, ...lastTeamUse === undefined ? {} : { lastTeamUse } }
      revision += 1
      ctx.emit('loader/volatile-update', [lastTeamUse === undefined ? ['selections'] : ['lastTeamUse', 'selections']])
    },
  }
}

/** The persona one Session really assembled. */
async function personaOf(ctx: Context, agent: Agent): Promise<string | undefined> {
  const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
  return assembly.sections.find(section => section.name === PERSONA_PREFIX_SECTION)?.text
}

describe('a brand-new Session starts on the last Team choice', () => {
  it('carries the switch and the Team by default when the setting is omitted', async () => {
    const h = await stack({
      lastTeamUse: { enabled: true, teamId: 'team-1', roleId: '', advisory: false },
    })
    const agent = await h.create('fresh-1')
    await waitForTeamApplication(h.ctx, agent)

    expect(h.teams.isEnabled(agent)).toBe(true)
    expect(h.doc().selections).toEqual([{ sessionId: 'fresh-1', teamId: 'team-1' }])
    // The Team is not merely stored: this Session's captain prompt is installed,
    // so its first message already runs inside the Team.
    expect(await personaOf(h.ctx, agent)).toBe('CAPTAIN PROMPT')
  }, 20000)

  it('leaves a new Session alone while the setting is off', async () => {
    const h = await stack({
      reuseLastSelection: false,
      lastTeamUse: { enabled: true, teamId: 'team-1', roleId: '', advisory: false },
    })
    const agent = await h.create('fresh-2')
    await settlePlugin()

    expect(h.teams.isEnabled(agent)).toBe(false)
    expect(h.doc().selections).toEqual([])
  }, 20000)

  it('remembers "collaboration on, no Team" as a real choice', async () => {
    const h = await stack({
      reuseLastSelection: true,
      lastTeamUse: { enabled: true, teamId: '', roleId: '', advisory: false },
    })
    const agent = await h.create('fresh-3')
    await settlePlugin()

    expect(h.teams.isEnabled(agent)).toBe(true)
    expect(h.doc().selections).toEqual([])
  }, 20000)

  it('remembers a switched-off collaboration instead of forcing it on', async () => {
    const h = await stack({
      reuseLastSelection: true,
      lastTeamUse: { enabled: false, teamId: 'team-1', roleId: '', advisory: false },
    })
    const agent = await h.create('fresh-4')
    await settlePlugin()

    expect(h.teams.isEnabled(agent)).toBe(false)
    expect(h.doc().selections).toEqual([])
  }, 20000)

  it('keeps the selection a draft already carries', async () => {
    const h = await stack({
      reuseLastSelection: true,
      lastTeamUse: { enabled: true, teamId: 'team-1', roleId: '', advisory: false },
      selections: [{ sessionId: 'draft-1', teamId: 'team-1', roleId: 'role-1' }],
    })
    const agent = await h.create('draft-1')
    await settlePlugin()

    // The remembered captain selection must not replace the member this draft
    // was already pointed at, and the mode it never decided must stay undecided.
    expect(h.doc().selections).toEqual([{ sessionId: 'draft-1', teamId: 'team-1', roleId: 'role-1' }])
    expect(h.teams.isEnabled(agent)).toBe(false)
  }, 20000)

  it('still inherits advisor consultation when the remembered Team no longer exists', async () => {
    const h = await stack({
      reuseLastSelection: true,
      lastTeamUse: { enabled: true, teamId: 'team-1', roleId: '', advisory: true },
    })
    // The Team is deleted after it was remembered.
    h.doc().teams.length = 0
    const warn = vi.spyOn(h.ctx.logger, 'warn')
    const agent = await h.create('fresh-5')
    await settlePlugin()

    expect(h.teams.isEnabled(agent)).toBe(false)
    expect(h.doc().selections).toEqual([])
    expect(h.doc().advisorySessions).toEqual(['fresh-5'])
    expect(warn.mock.calls.map(call => call.map(String).join(' ')).join('\n')).toContain('no longer exists')
  }, 20000)
})

describe('the last choice is recorded only from an explicit act', () => {
  it('records the mode the Host appends and the Team the user then picks', async () => {
    const h = await stack()
    const agent = await h.create('work-1')
    await settlePlugin()
    expect(h.doc().lastTeamUse).toBeUndefined()

    // The user turns the composer switch on: the Host appends its own event.
    await h.teams.setEnabled(agent, true)
    await vi.waitFor(() => {
      expect(h.doc().lastTeamUse).toEqual({ enabled: true, teamId: '', roleId: '', advisory: false })
    })

    // A Team pick is written by the composer together with the selection, so it
    // needs no Host edge of its own: the document carries both in one write.
    h.select([{ sessionId: 'work-1', teamId: 'team-1' }], { enabled: true, teamId: 'team-1', roleId: '', advisory: false })
    await vi.waitFor(() => {
      expect(h.doc().lastTeamUse).toEqual({ enabled: true, teamId: 'team-1', roleId: '', advisory: false })
    })
  }, 20000)

  it('hands the advisor gate to a new Session independently of the Team mode', async () => {
    const h = await stack({
      reuseLastSelection: true,
      // The gate was on and Agent Teams was off: the two choices are independent.
      lastTeamUse: { enabled: false, teamId: '', roleId: '', advisory: true },
    })
    const agent = await h.create('work-gate')
    await settlePlugin()
    // The gate carried over without switching collaboration on.
    expect(h.doc().advisorySessions).toContain(agent.session.id)
    expect(h.doc().lastTeamUse).toEqual({ enabled: false, teamId: '', roleId: '', advisory: true })
  }, 20000)

  it('inherits both switches in successive Sessions without overwriting a missing member choice', async () => {
    const lastTeamUse = { enabled: true, teamId: 'team-1', roleId: 'deleted-role', advisory: true }
    const h = await stack({
      reuseLastSelection: true,
      lastTeamUse,
    })
    for (const id of ['work-9', 'work-10']) {
      const agent = await h.create(id)
      expect(h.teams.isEnabled(agent)).toBe(true)
      expect(h.doc().selections).toContainEqual({ sessionId: id, teamId: 'team-1' })
      expect(h.doc().advisorySessions).toContain(id)
      expect(h.doc().lastTeamUse).toEqual(lastTeamUse)
    }
  }, 20000)

  it('records a switched-off collaboration as the last choice', async () => {
    const h = await stack({ selections: [{ sessionId: 'work-2', teamId: 'team-1' }] })
    const agent = await h.create('work-2')
    await settlePlugin()

    // The Host appends nothing when the mode does not move, so the Session has to
    // be on first; the click that turns it off is what gets remembered.
    await h.teams.setEnabled(agent, true)
    await vi.waitFor(() => {
      expect(h.doc().lastTeamUse).toEqual({ enabled: true, teamId: 'team-1', roleId: '', advisory: false })
    })
    await h.teams.setEnabled(agent, false)
    await vi.waitFor(() => {
      expect(h.doc().lastTeamUse).toEqual({ enabled: false, teamId: 'team-1', roleId: '', advisory: false })
    })
  }, 20000)

  it('does not rewrite the remembered choice when a conversation is only opened', async () => {
    const h = await stack({
      reuseLastSelection: true,
      lastTeamUse: { enabled: true, teamId: 'team-1', roleId: '', advisory: false },
    })
    const agent = await h.create('work-3')
    await waitForTeamApplication(h.ctx, agent)
    const recorded = h.doc().lastTeamUse

    // Reopening a Session this deployment already knows adds no decision: no
    // `team/mode` event and no selection write happen, so what the next new
    // Session starts from is unchanged.
    await settlePlugin()
    expect(h.doc().lastTeamUse).toEqual(recorded)
  }, 20000)
})
