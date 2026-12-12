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
 * The remembered value is therefore the pair (Agent Teams mode, selected Team or
 * individually addressed member) that the user last left behind. It is recorded
 * only from an explicit act — the Host appending its own `team/mode` event, or a
 * Session's selection record moving — so merely opening a conversation never
 * rewrites what the next one will start from.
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
  /** Whether one Session root currently has Agent Teams on. */
  isEnabled(caller: Agent): boolean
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
  /**
   * Record one Session's advisor consultation gate as the user just left it.
   *
   * The gate is a per-Session list in the configuration, so nothing about it
   * survives into the next Session on its own. Remembering it here is what lets
   * a new conversation start with the same answer the last one ended with,
   * which is the whole point of the reuse setting.
   * @param session - the Session whose gate moved.
   * @param enabled - the gate's new state.
   */
  observeAdvisory(session: Session, enabled: boolean): void
  /** Release this activation's state. */
  dispose(): void
}

/** The remembered value with an empty selection, which is the schema default. */
function emptyUse(): LastTeamUseRecord {
  return { enabled: false, teamId: '', roleId: '', advisory: false }
}

/** Normalize one stored record, tolerating a document written without `roleId`. */
function normalize(record: LastTeamUseRecord | undefined): LastTeamUseRecord {
  if (record === undefined) return emptyUse()
  return {
    enabled: record.enabled === true,
    teamId: (record.teamId ?? '').trim(),
    roleId: (record.roleId ?? '').trim(),
    advisory: record.advisory === true,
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

/**
 * Write this Session's selection into the settings document, fenced by revision.
 *
 * The write is the same one the composer performs, so the Session's own reconcile
 * adopts the Team exactly as it would after a click. A revision that moved under
 * us (the Settings page saving, another Session selecting) is retried against the
 * fresh document rather than overwriting it.
 * @param ctx - host context providing the settings registry.
 * @param config - live plugin configuration carrying the selections.
 * @param namespace - this plugin's settings entry id.
 * @param sessionId - the Session receiving the selection.
 * @param teamId - the Team to select.
 * @param roleId - the member to address individually, or an empty string for the captain.
 */
async function writeSelection(
  ctx: Context,
  config: Config,
  namespace: string,
  sessionId: string,
  teamId: string,
  roleId: string,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const revision = currentRevision(ctx, namespace)
    if (revision === undefined) return
    const others = (config.selections?.get() ?? []).filter(row => !sameSession(row.sessionId, sessionId))
    const record: TeamSelectionRecord = {
      sessionId,
      teamId,
      ...roleId === '' ? {} : { roleId },
    }
    try {
      await ctx.settings.update(namespace, { selections: [...others, record] }, revision)
      return
    } catch (error: unknown) {
      if (attempt === 2) {
        ctx.logger.warn(`${LOG}: the inherited Team selection could not be written: %s`, String(error))
      }
    }
  }
}

/**
 * Write the advisor consultation gate for one Session.
 *
 * The gate is a per-Session list rather than a Session field, so a new
 * conversation does not carry it on its own; this is what lets a Session start
 * with the same answer the last one ended with. The list is rewritten as a whole
 * because a settings update replaces the field.
 * @param ctx - host context providing the settings document.
 * @param config - live plugin configuration carrying the gate list.
 * @param namespace - this plugin's settings entry id.
 * @param sessionId - Session whose gate is being set.
 * @param enabled - whether the advisor may be consulted in that Session.
 */
async function writeAdvisory(
  ctx: Context,
  config: Config,
  namespace: string,
  sessionId: string,
  enabled: boolean,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const revision = currentRevision(ctx, namespace)
    if (revision === undefined) return
    const others = (config.advisorySessions?.get() ?? []).filter(id => id !== sessionId)
    const next = enabled ? [...others, sessionId] : others
    try {
      await ctx.settings.update(namespace, { advisorySessions: next }, revision)
      return
    } catch (error: unknown) {
      if (attempt === 2) {
        ctx.logger.warn(`${LOG}: the inherited advisor gate could not be written: %s`, String(error))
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
  /**
   * Every Agent Teams mode this activation saw the Host append, by Session.
   *
   * The projection's *view* always carries a boolean (it reports `enabled: false`
   * for a Session that never decided), so it cannot answer "never decided". These
   * events can: the Host appends one exactly when the mode really moves.
   */
  const observedModes = new Map<string, boolean>()
  /** Sessions this activation already handed a remembered choice to. */
  const inherited = new Set<string>()
  /**
   * The choice being handed to a Session right now, before its selection record
   * exists.
   *
   * `inherit` switches the mode on first and writes the selection second, and
   * the mode switch is what makes the Host append `team/mode`. Without this the
   * mode event would read an empty selection and remember "on, no Team" — which
   * is exactly the state a browser run caught, and it silently disarms the next
   * new Session.
   */
  const handing = new Map<string, { teamId: string; roleId: string }>()

  /** The remembered combination, read from the live document. */
  const read = (): LastTeamUseRecord => normalize(config.lastTeamUse?.get())

  /** Persist one remembered combination, fenced by revision and retried on conflict. */
  const persist = async (next: LastTeamUseRecord): Promise<void> => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (disposed) return
      const revision = currentRevision(ctx, namespace)
      if (revision === undefined) return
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

  /** Remember one combination, writing only when it really moved. */
  const remember = (next: LastTeamUseRecord): void => {
    if (disposed) return
    if (sameUse(read(), next)) return
    writes = writes.then(() => persist(next)).catch(() => {})
  }

  return {
    async inherit(agent: Agent, signal?: AbortSignal): Promise<void> {
      if (disposed) return
      // Off by default: a deployment that never opted in keeps the Host's
      // behaviour, where a new Session starts with Agent Teams off and no Team.
      if (config.reuseLastSelection?.get() !== true) return
      const session = agent.session
      if (session.header.origin === 'subagent') return
      // `firstLiveSeq` is the seed length: zero means this Session has no history
      // at all. A reopened conversation, and a draft stored earlier, both carry
      // events and must keep the settings they were left with.
      if (session.firstLiveSeq !== 0) return
      // One hand-over per Session: a second `agent/created` for the same Session
      // (a preset switch) must not re-decide what that Session already has.
      if (inherited.has(canonical(session.id))) return
      // A Session that already carries its own selection keeps it.
      if ((config.selections?.get() ?? []).some(row => sameSession(row.sessionId, session.id))) return
      const last = read()
      // The two remembered choices are independent: a deployment can hand a new
      // Session the gate without switching Agent Teams on, so the mode alone
      // must not veto the hand-over.
      if (!last.enabled && !last.advisory) return
      if (!last.enabled) {
        // Gate-only hand-over: there is no Team to install and no mode to switch,
        // so the gate is the one thing this activation writes.
        inherited.add(canonical(session.id))
        await writeAdvisory(ctx, config, namespace, session.id, true)
        return
      }
      // `get` reads a service without the inject requirement: Agent Teams is an
      // optional Host package, so it must never become a hard dependency here.
      const surface = ctx.get('agentTeams') as unknown as TeamModeSurface | undefined
      if (surface === undefined) {
        // Without an Agent Teams service there is no mode to switch, but the
        // gate is this plugin's own setting and still applies.
        if (last.advisory) {
          inherited.add(canonical(session.id))
          await writeAdvisory(ctx, config, namespace, session.id, true)
        }
        return
      }
      const team = last.teamId === '' ? undefined : findTeam(config.teams.get(), last.teamId)
      if (last.teamId !== '' && team === undefined) {
        ctx.logger.warn(
          `${LOG}: the remembered Team "%s" no longer exists, so this new Session starts without one`,
          last.teamId,
        )
        return
      }
      let roleId = last.roleId
      if (team !== undefined && roleId !== '' && findMemberById(team, roleId) === undefined) {
        ctx.logger.warn(
          `${LOG}: the remembered member "%s" is gone from Team "%s", so its captain leads this Session`,
          roleId, team.id,
        )
        roleId = ''
      }
      inherited.add(canonical(session.id))
      handing.set(canonical(session.id), { teamId: team?.id ?? '', roleId })
      try {
        await surface.setEnabled(agent, true, signal)
      } catch (error: unknown) {
        // The Session keeps working without a Team, exactly as if the option
        // were off; a creation edge must never fail over a convenience.
        ctx.logger.warn(`${LOG}: Agent Teams could not be switched on for the new Session: %s`, String(error))
        handing.delete(canonical(session.id))
        return
      }
      try {
        if (team !== undefined) await writeSelection(ctx, config, namespace, session.id, team.id, roleId)
        if (last.advisory) await writeAdvisory(ctx, config, namespace, session.id, true)
      } finally {
        handing.delete(canonical(session.id))
      }
    },

    observeMode(session: Session, enabled: boolean): void {
      if (disposed) return
      if (session.header.origin === 'subagent') return
      observedModes.set(canonical(session.id), enabled)
      // This edge runs from the Agent Teams service call, not from the Loader, so
      // it is outside any Host transaction and may write. The selection half is
      // written by the composer together with the selection record itself — and
      // by `inherit` below, whose mode switch lands before that record does.
      const selection = handing.get(canonical(session.id))
        ?? selectionOf(config.selections?.get() ?? [], session.id)
      remember({ ...read(), enabled, ...selection })
    },

    observeAdvisory(session: Session, enabled: boolean): void {
      if (disposed) return
      if (session.header.origin === 'subagent') return
      // Only this field moves: the Team half is written by the mode and
      // selection edges, and rewriting it from here would drop a choice the
      // user made after the gate moved.
      remember({ ...read(), advisory: enabled })
    },

    dispose(): void {
      disposed = true
    },
  }
}
