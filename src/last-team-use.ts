/**
 * Remember the last Team combination a user chose, and hand it to the next new
 * Session.
 *
 * Two Host facts make this a plugin concern rather than a Host default:
 *
 * - `agentTeams.defaultEnabled` can force Agent Teams ON for every new root
 *   Session, but it cannot say WHICH Team, and it cannot remember "off".
 * - this plugin's `selections` are keyed by `sessionId`, so they describe one
 *   Session each and never carry "the last combination" across Sessions.
 *
 * The composer records explicit Team, member, and advisor choices with their
 * settings writes. This module records the Host's `team/mode` events and hands
 * the remembered values to new Sessions.
 *
 * The hand-over happens on `agent/created`, before the composer is first drawn
 * and long before the Session's first request: the Host appends `team/mode`
 * through the Agent Teams service (exactly what its own `defaultEnabled` does)
 * and the selection is written through this plugin's settings document, which is
 * what makes that Session's first reconcile apply the Team. Only a Session with
 * no history at all is touched, so a reopened conversation and a draft that
 * already carries a choice keep their own settings.
 * @module dsh-agent-team-presets/last-team-use
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-settings'
import type { Config } from './config.ts'
import { findMemberById, findTeam } from './presets.ts'
import type { LastTeamUseRecord, TeamSelectionRecord } from './types.ts'

/** Diagnostics prefix for the failures this module only reports. */
const LOG = 'agent-team-presets'

/**
 * The Agent Teams surface this module needs, when the deployment composes it.
 *
 * Declared structurally rather than imported: Agent Teams is an optional Host
 * package, and a deployment without it must keep running everything else.
 */
interface TeamModeSurface {
  /** Append this root's Agent Teams mode and flush it. */
  setEnabled(agent: Agent, enabled: boolean, signal?: AbortSignal): Promise<void>
}

/** The remembered-combination store, owned by one plugin activation. */
export interface LastTeamUse {
  /**
   * Give one brand-new Session the remembered switch and selection.
   *
   * A Session with any history, or one that already carries a Team mode or a
   * selection, is left exactly as it is.
   * @param agent - the Agent the Host just created.
   * @param signal - cancellation checked before changing anything.
   */
  inherit(agent: Agent, signal?: AbortSignal): Promise<void>
  /**
   * Record one Session root's Agent Teams mode as the user just left it.
   * @param session - the Session whose mode event was appended.
   * @param enabled - the mode that event carries.
   */
  observeMode(session: Session, enabled: boolean): void
  /** Release this activation's state. */
  dispose(): void
}

/** Normalize one stored record, including documents written before advisory was tracked. */
function normalize(record: LastTeamUseRecord | undefined): LastTeamUseRecord {
  return {
    enabled: record?.enabled === true,
    teamId: (record?.teamId ?? '').trim(),
    roleId: (record?.roleId ?? '').trim(),
    advisory: record?.advisory === true,
  }
}

/** Whether two remembered combinations mean the same thing. */
function sameUse(left: LastTeamUseRecord, right: LastTeamUseRecord): boolean {
  return left.enabled === right.enabled && left.teamId === right.teamId && left.roleId === right.roleId
    && left.advisory === right.advisory
}

/**
 * Whether two Session identities name the same Session.
 *
 * The page and the Host may each pass the identity with or without the
 * `session-` prefix, so both forms must match one stored record.
 * @param left - one Session identity.
 * @param right - the other Session identity.
 * @returns whether they address the same Session.
 */
function canonical(sessionId: string): string {
  return sessionId.startsWith('session-') ? sessionId.slice('session-'.length) : sessionId
}

function sameSession(left: string, right: string): boolean {
  return left === right || canonical(left) === canonical(right)
}

/**
 * Read one Session's stored selection, normalized to the remembered shape.
 * @param rows - every stored selection record.
 * @param sessionId - the Session identity to read.
 * @returns the Team and member identity, or empty strings when nothing is selected.
 */
function selectionOf(rows: readonly TeamSelectionRecord[], sessionId: string): { teamId: string; roleId: string } {
  const row = rows.find(entry => sameSession(entry.sessionId, sessionId))
  return row === undefined
    ? { teamId: '', roleId: '' }
    : { teamId: row.teamId, roleId: (row.roleId ?? '').trim() }
}

/**
 * Read the revision this plugin's settings document stands at.
 * @param ctx - host context providing the settings registry.
 * @param namespace - this plugin's settings entry id.
 * @returns the entry's revision, or undefined when it has no configurable entry.
 */
function currentRevision(ctx: Context, namespace: string): number | undefined {
  return ctx.settings.describe().find(row => row.ns === namespace)?.revision
}

/** Apply both inherited settings at the same document revision. */
async function writeInheritedSettings(
  ctx: Context,
  config: Config,
  namespace: string,
  sessionId: string,
  selection: TeamSelectionRecord | undefined,
  advisory: boolean,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const revision = currentRevision(ctx, namespace)
    if (revision === undefined) return
    const selections = config.selections?.get() ?? []
    if (selections.some(row => sameSession(row.sessionId, sessionId))) return
    const advisorySessions = config.advisorySessions?.get() ?? []
    const enableAdvisory = advisory && !advisorySessions.some(id => sameSession(id, sessionId))
    if (selection === undefined && !enableAdvisory) return
    try {
      await ctx.settings.update(namespace, {
        ...(selection === undefined ? {} : { selections: [...selections, selection] }),
        ...(enableAdvisory ? { advisorySessions: [...advisorySessions, sessionId] } : {}),
      }, revision)
      return
    } catch (error: unknown) {
      if (attempt === 2) {
        ctx.logger.warn(`${LOG}: the inherited Team settings could not be written: %s`, String(error))
      }
    }
  }
}

/**
 * Register the last-Team-use memory on one plugin activation.
 * @param ctx - host context providing settings, projections, and the Agent registry.
 * @param config - live plugin configuration carrying the preference and the selections.
 * @param namespace - this plugin's settings entry id.
 * @returns the memory, whose `dispose` releases it.
 */
export function registerLastTeamUse(ctx: Context, config: Config, namespace: string): LastTeamUse {
  let disposed = false
  /** Serializes settings writes so two quick choices cannot land out of order. */
  let writes: Promise<void> = Promise.resolve()
  /** Ignore the mode event emitted while applying a remembered choice. */
  const inheriting = new Set<string>()

  /** The remembered combination, read from the live document. */
  const read = (): LastTeamUseRecord => normalize(config.lastTeamUse?.get())

  /** Persist the collaboration choice alongside the latest advisor preference. */
  const persist = async (sessionId: string, enabled: boolean): Promise<void> => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (disposed) return
      const revision = currentRevision(ctx, namespace)
      if (revision === undefined) return
      const previous = read()
      const selection = selectionOf(config.selections?.get() ?? [], sessionId)
      const next = { ...previous, enabled, ...selection }
      if (sameUse(previous, next)) return
      try {
        await ctx.settings.update(namespace, { lastTeamUse: next }, revision)
        return
      } catch (error: unknown) {
        if (attempt === 2) {
          ctx.logger.warn(`${LOG}: the last Team choice could not be remembered: %s`, String(error))
        }
      }
    }
  }

  return {
    async inherit(agent: Agent, signal?: AbortSignal): Promise<void> {
      if (disposed) return
      if (config.reuseLastSelection?.get() === false) return
      const session = agent.session
      if (session.header.origin === 'subagent') return
      // `firstLiveSeq` is the seed length: zero means this Session has no history
      // at all. A reopened conversation, and a draft stored earlier, both carry
      // events and must keep the settings they were left with.
      if (session.firstLiveSeq !== 0) return
      const sessionKey = canonical(session.id)
      await writes
      if (disposed || signal?.aborted || inheriting.has(sessionKey)) return
      // A Session that already carries its own selection keeps it.
      if ((config.selections?.get() ?? []).some(row => sameSession(row.sessionId, session.id))) return
      const last = read()
      if (!last.enabled && !last.advisory) return
      // `get` reads a service without the inject requirement: Agent Teams is an
      // optional Host package, so it must never become a hard dependency here.
      const surface = ctx.get('agentTeams') as unknown as TeamModeSurface | undefined
      let selection: TeamSelectionRecord | undefined
      if (last.enabled && surface !== undefined) {
        const team = last.teamId === '' ? undefined : findTeam(config.teams.get(), last.teamId)
        if (last.teamId !== '' && team === undefined) {
          ctx.logger.warn(`${LOG}: the remembered Team "%s" no longer exists, so this new Session starts without one`, last.teamId)
        } else {
          inheriting.add(sessionKey)
          try {
            await surface.setEnabled(agent, true, signal)
            if (team !== undefined) {
              const member = last.roleId === '' ? undefined : findMemberById(team, last.roleId)
              if (last.roleId !== '' && member === undefined) {
                ctx.logger.warn(`${LOG}: the remembered member "%s" is gone from Team "%s", so its captain leads this Session`, last.roleId, team.id)
              }
              selection = { sessionId: session.id, teamId: team.id, ...(member === undefined ? {} : { roleId: last.roleId }) }
            }
          } catch (error: unknown) {
            ctx.logger.warn(`${LOG}: Agent Teams could not be switched on for the new Session: %s`, String(error))
          } finally {
            inheriting.delete(sessionKey)
          }
        }
      }
      if (disposed || signal?.aborted) return
      await writeInheritedSettings(ctx, config, namespace, session.id, selection, last.advisory)
    },

    observeMode(session: Session, enabled: boolean): void {
      if (disposed) return
      if (session.header.origin === 'subagent') return
      if (inheriting.has(canonical(session.id))) return
      writes = writes.then(() => persist(session.id, enabled)).catch(error => {
        ctx.logger.warn(`${LOG}: the last Team choice could not be remembered: %s`, String(error))
      })
    },

    dispose(): void {
      disposed = true
    },
  }
}
