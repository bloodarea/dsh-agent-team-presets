/**
 * Live Host configuration of the Agent Team presets plugin.
 *
 * Volatile settings writes commit into the running references without
 * remounting the plugin and emit `loader/volatile-update`
 * to this fiber's context.
 * @module dsh-agent-team-presets/config
 */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { toolMode } from './presets.ts'
import { ADVISOR_KIND_IDS } from './advisor/kinds.ts'
import type {
  AdvisorEntry, AdvisorKind, AdvisorMode, LastTeamUseRecord, TeamCaptainPreset, TeamCategory,
  TeamCategoryAssignment, TeamPreset, TeamSelectionRecord,
} from './types.ts'

/** Fields every Team slot stores, whether it is the captain or one member. */
const teamSlotFields = {
  name: z.string().default(''),
  color: z.string().default(''),
  description: z.string().default(''),
  toolMode: z.union(['all', 'custom']),
  tools: z.array(z.string()).default([]),
  systemPrompt: z.string().default(''),
}

/** The captain leads the Session, so it stores no route of its own. */
const captainSchema = z.object(teamSlotFields)

/** A member stores the route it runs on. */
const memberSchema = z.object({
  ...teamSlotFields,
  id: z.string(),
  provider: z.string().default(''),
  model: z.string().default(''),
  reasoningEffort: z.string().default(''),
})

/** Advisor kind identities this plugin defines; see {@link AdvisorKind}. */
export const ADVISOR_TYPES = ADVISOR_KIND_IDS

/**
 * Consultation modes this plugin offers; see {@link AdvisorMode}.
 *
 * Mutually exclusive by design: there is deliberately no combined mode, so the
 * two ways an advisor can join the work never both run in one Session.
 */
export const ADVISOR_MODES = ['tool', 'proactive'] as const

/**
 * The one configuration instance of one advisor kind, as the document stores it.
 *
 * Only what a user decides: whether the kind is on, and which model resource
 * answers for it. The kind's instructions and runtime budgets are plugin code.
 */
const advisorEntrySchema = z.object({
  provider: z.string().default(''),
  model: z.string().default(''),
  thinkingEffort: z.string().default(''),
  enabled: z.boolean().default(false),
})

/**
 * Per-kind advisor configuration, with a migration from the old member list.
 *
 * Keyed by kind rather than a list, so the invariant "one instance per kind" is
 * structural: a document cannot hold two entries for the same advisor, and a
 * kind the plugin does not ship is dropped on read instead of becoming a row
 * the page would have to reject.
 *
 * A document written by the member-based version holds an ARRAY here. Reading it
 * through the new shape alone would silently drop the user's route and leave the
 * advisor looking unconfigured, so the legacy array is migrated on read: its
 * first enabled general-text member supplies the route, and every other member
 * is discarded along with the member model itself.
 */
/**
 * Per-kind advisor configuration.
 *
 * Keyed by kind rather than a list, so the invariant "one instance per kind" is
 * structural: a document cannot hold two entries for the same advisor, and a
 * kind the plugin does not ship is dropped on read instead of becoming a row
 * the page would have to reject.
 */
const advisorsSchema = z.union([
  z.dict(advisorEntrySchema, z.union(ADVISOR_KIND_IDS)),
  // The member-list version stored an array here. An empty one carries no route
  // to keep, and refusing it would fail the whole activation for a document
  // that says nothing — so it reads as "no advisor configured".
  z.transform(z.array(z.any()), (): Partial<Record<AdvisorKind, AdvisorEntry>> => ({})),
]).default({})


/**
 * Display-only discovery metadata.
 *
 * Stored beside the runtime fields but never read by the composition path. The
 * empty defaults keep an old document loading unchanged; the exporter drops
 * empty fields so a document only carries what the user actually filled in.
 */
const metadataSchema = z.object({
  summary: z.string().default(''),
  tags: z.array(z.string()).default([]),
  useCases: z.array(z.string()).default([]),
  quickPrompts: z.array(z.string()).default([]),
  notes: z.string().default(''),
})

const teamSchema = z.object({
  id: z.string().required(),
  name: z.string().default(''),
  description: z.string().default(''),
  metadata: metadataSchema,
  officialSkills: z.array(z.object({ skillId: z.string().required(), roleName: z.string().required() })).default([]),
  captain: captainSchema,
  members: z.array(memberSchema).default([]),
})

/** One user-created local grouping of Teams; UI data only. */
const categorySchema = z.object({
  id: z.string().required(),
  name: z.string().default(''),
  order: z.number().default(0),
})

/** One local `teamId → categoryId` membership. */
const categoryAssignmentSchema = z.object({
  teamId: z.string().required(),
  categoryId: z.string().required(),
})

const selectionSchema = z.object({
  sessionId: z.string().required(),
  teamId: z.string().required(),
  // Optional: a record written before individual member chat existed carries no
  // role and keeps its original captain-led meaning.
  roleId: z.string(),
})

/**
 * The Team switch and selection the user last chose explicitly.
 *
 * Stored beside the preference it serves, exactly like `seededDefaults`: it is
 * state the plugin writes, not a value a user edits, and a settings write may
 * only carry volatile fields. An empty `teamId` is a remembered "no Team".
 */
const lastTeamUseSchema = z.object({
  enabled: z.boolean().default(false),
  teamId: z.string().default(''),
  roleId: z.string().default(''),
  /**
   * Whether the advisor consultation gate was on for the Session this record
   * remembers. Absent on a document written before the gate was remembered,
   * which reads as "was off" — the same state that Session actually had.
   */
  advisory: z.boolean().default(false),
})

/** Captain members that named a route before the Session owned the model. */
export const LEGACY_CAPTAIN_ROUTE_KEYS = ['provider', 'model', 'reasoningEffort'] as const

/**
 * Whether one loaded captain still carries a route of its own.
 *
 * Schemastery merges members its schema does not declare, so a Team stored
 * before captains stopped owning a route still arrives with these keys.
 * @param captain - one loaded captain.
 * @returns whether any former route member survived loading.
 */
export function hasLegacyCaptainRoute(captain: TeamCaptainPreset): boolean {
  return LEGACY_CAPTAIN_ROUTE_KEYS.some(key => key in captain)
}

/**
 * Rebuild one Team with every captain reduced to the fields a captain owns.
 * @param team - one loaded Team preset.
 * @returns the Team whose captain carries no route, or the input when it had none.
 */
export function withoutCaptainRoute(team: TeamPreset): TeamPreset {
  if (!hasLegacyCaptainRoute(team.captain)) return team
  // Remove only the obsolete fields, preserving unknown extension fields.
  const captain = { ...team.captain, toolMode: toolMode(team.captain) }
  for (const key of LEGACY_CAPTAIN_ROUTE_KEYS) delete (captain as Record<string, unknown>)[key]
  return { ...team, captain }
}

/**
 * Reduce every Team of one configuration to captains without a route.
 * @param teams - every loaded Team preset.
 * @returns the same Teams, with a rebuilt captain wherever a route was stored.
 */
export function withoutCaptainRoutes(teams: readonly TeamPreset[]): TeamPreset[] {
  return teams.map(withoutCaptainRoute)
}

/** Live plugin configuration read by the Team preset runtime. */
export interface Config {
  /** Every configured Team preset. */
  teams: Volatile<TeamPreset[]>
  /** Every Session's active Team preset. */
  selections: Volatile<TeamSelectionRecord[]>
  /**
   * Sessions whose Advisory team consultation is switched on.
   *
   * A run-time gate owned by the composer's model menu, not a stored Team
   * definition: the Settings page configures what the Advisory team is, and this
   * list decides which Sessions may start it. Kept as identities rather than a
   * flag on the selection record because consultation is independent of which
   * Team leads the Session.
   */
  advisorySessions: Volatile<string[]>
  /**
   * Whether the advisor capability is switched on for this deployment.
   *
   * The outer gate: while it is off no Session may consult, no review runs, and
   * the consultation skill is not advertised. A Session's own gate narrows this
   * further; it can never widen it.
   */
  /**
   * Per-kind advisor configuration, keyed by kind.
   *
   * One entry per advisor kind the plugin ships. A kind absent from this map is
   * treated as not configured, which is what a freshly upgraded document looks
   * like before the user picks a route.
   */
  advisors: Volatile<Partial<Record<AdvisorKind, AdvisorEntry>>>
  /** How consultation joins the work: on demand, or by Runtime review. */
  advisoryMode: Volatile<AdvisorMode>
  /** Whether Watchdog is active for Team preset sessions. */
  watchdogEnabled: Volatile<boolean>
  /**
   * Whether a new Session starts on the last Team switch and selection.
   *
   * Off by default: a deployment that never opted in keeps the Host's own
   * behaviour, where a new Session starts with Agent Teams off and no Team.
   * Optional on the interface because a hand-written Config (a test double, an
   * older embedding) predates the field and must still run.
   */
  reuseLastSelection?: Volatile<boolean>
  /**
   * The Team switch and selection the user last chose explicitly.
   *
   * Written by the plugin itself, never by the settings page. Optional for the
   * same reason as {@link Config.reuseLastSelection}.
   */
  lastTeamUse?: Volatile<LastTeamUseRecord>
  /**
   * Identities of the shipped default presets this deployment has been offered.
   *
   * A shipped preset is recorded here once, when the deployment first held it —
   * whether this plugin installed it or the user restored it — so the defaults
   * are installed exactly once and a preset the user deletes stays deleted. Only
   * an explicit restore in Settings puts one back.
   */
  seededDefaults: Volatile<string[]>
  /** Continuable-subagent provider used for a fresh member. */
  freshProvider: string
  /** Continuable-subagent provider used for a member forked from the captain's turns. */
  forkProvider: string
  /**
   * User-created local Team categories.
   *
   * Local UI organisation only: never exported with a Team preset, never read by
   * the runtime, and never used to identify a Team. Deleting a category removes
   * the grouping, never the Teams inside it.
   */
  categories: Volatile<TeamCategory[]>
  /** Local `teamId → categoryId` memberships, keyed by stable Team identity. */
  teamCategories: Volatile<TeamCategoryAssignment[]>
  /**
   * Absolute directory holding the private Team Skill store.
   *
   * Empty derives it from the Harness home (`$DSH_HOME`, else `~/.dsh`) under a
   * plugin-owned directory. v0.2.1-rc.2 publishes no per-plugin data-directory
   * API, so this knob exists to make the location explicit when a deployment
   * wants one — it is never a user or project skill directory.
   */
  skillRoot: string
}

/** Runtime schema of {@link Config}. */
export const Config = z.object({
  teams: z.array(teamSchema).default([]).volatile(),
  selections: z.array(selectionSchema).default([]).volatile(),
  advisorySessions: z.array(z.string()).default([]).volatile(),
  advisors: advisorsSchema.volatile(),
  advisoryMode: z.union(ADVISOR_MODES).default('tool').volatile(),
  watchdogEnabled: z.boolean().default(true).volatile(),
  reuseLastSelection: z.boolean().default(false).volatile(),
  lastTeamUse: lastTeamUseSchema.default({}).volatile(),
  // Volatile because it is written beside `teams` in the one startup pass that
  // installs the shipped defaults: a settings write may only carry volatile
  // fields, and a second writer on the same document would race the first.
  seededDefaults: z.array(z.string()).default([]).volatile(),
  freshProvider: z.string().default('spawn'),
  forkProvider: z.string().default('fork'),
  categories: z.array(categorySchema).default([]).volatile(),
  teamCategories: z.array(categoryAssignmentSchema).default([]).volatile(),
  skillRoot: z.string().default(''),
})
