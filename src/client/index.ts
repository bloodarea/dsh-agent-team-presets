/**
 * Browser half of the Agent Team presets plugin: the Settings page that
 * configures Teams and the composer control that selects one per Session.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-typert-protocol'
// Type-only: the forwarded-Host-event key face `ctx.remote.$on` accepts.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import teamPresetsRemote from 'dsh-agent-team-presets/remote'
import type {} from 'dsh-agent-team-presets/remote'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the ctx.configForms Context merge and the `settings.section` slot.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { AdvisorToolRow, ADVISOR_TOOLVIEW_KEY, ADVISOR_TOOLVIEW_LOCALE } from './AdvisorToolRow.tsx'
import { ComposerTeamSelect } from './ComposerTeamSelect.tsx'
import { AdvisoryModePane, AdvisoryModeToggle, ADVISORY_PANE_KEY } from './AdvisoryModeToggle.tsx'
import type { AdvisoryModeToggleInjected } from './AdvisoryModeToggle.tsx'
import { TeamRosterAction } from './TeamRosterAction.tsx'
import { registerAgentCardBadgeAdapters } from './agent-card-badges.tsx'
import { teamAppearance } from './appearance.ts'
import type { RosterAppearanceRegistry } from './appearance.ts'
import { TeamPresetsSection } from './TeamPresetsSection.tsx'
import { TeamPresetsController, TEAM_PRESETS_NS } from './team-presets-controller.ts'
import type { TeamPresetsInjected } from './team-presets-controller.ts'
import { TeamSkillsController } from './team-skills-controller.ts'
import { CardPatchesController } from './card-patches-controller.ts'
import { en, NS, zh } from './locales.ts'
import type { TeamPresetsLocaleKey } from './locales.ts'

export type { TeamPresetsSectionProps } from './TeamPresetsSection.tsx'
export type { ComposerTeamSelectProps } from './ComposerTeamSelect.tsx'
export type { TeamPresetsInjected, TeamPresetsState } from './team-presets-controller.ts'
export type { TeamPresetsLocaleKey } from './locales.ts'
export { TEAM_PRESETS_NS }

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Agent Team presets page and composer copy. */
    'settings.agentTeamPresets': TeamPresetsLocaleKey
  }
}

/**
 * Required services (cordis fiber inject).
 *
 * `remote.settings` is the namespace the composer's selection write goes
 * through, and the shared describe mirror every settings surface reads is
 * reached through `configForms`. Both are named explicitly because the cordis
 * property proxy resolves a namespaced service RELATIVE to the context that
 * reads it: `ctx.remote.settings` only resolves where the reading fiber (or an
 * ancestor in the same isolate) declares `remote.settings` in its own inject
 * set. A context that reads it without that declaration throws
 * `cannot get property "remote.settings" without inject`, which is exactly the
 * failure mode this plugin's own scope must never reproduce.
 *
 * `remote.models` is the same rule for the advisor page: it reads the provider
 * catalogue through `ctx.remote.models.catalog()`, and without this entry the
 * read is dispatched with no arguments and the Host answers
 * `Remote payload must contain exactly one plain-object args field`. That
 * surfaced as "the provider catalogue cannot be read at all", which hid every
 * provider and model picker behind an unavailable state.
 */
export const inject = [
  'slots', 'locale', 'configForms', 'remote', 'remote.session', 'remote.settings', 'remote.models',
  'sessions', 'uiWorkspace',
]

/**
 * Host notifications that change which provider routes exist.
 *
 * The Team model pickers read the same Host catalogue as the composer model
 * picker, so a page left open invalidates on the same events: adapters coming
 * and going, a settings commit, and a credential landing or disappearing.
 */
const CATALOGUE_INVALIDATIONS = [
  'llm/adapters-updated',
  'settings/document-updated',
  'credentials/record-updated',
  'credentials/reference-updated',
] as const

/**
 * Register the Settings page and the composer control once this plugin's tool
 * catalog Remote is mounted, so both read the deployment's real tool list.
 * @param ctx - the browser plugin context.
 * @returns disposer withdrawing the UI and the Remote contribution.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  try {
    return await applyUi(ctx)
  } catch (error: unknown) {
    // A browser entry that fails activation is replaced by one summary line, so
    // the cause has to be reported here or it is unrecoverable for the user and
    // for whoever has to fix it.
    console.error('[team-presets] the browser half failed to activate:', error)
    throw error
  }
}

/**
 * Mount the Remote contribution and register the UI.
 * @param ctx - the browser plugin context.
 * @returns disposer withdrawing the UI and the Remote contribution.
 */
async function applyUi(ctx: ClientContext): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(teamPresetsRemote)
  // The Team Skill panel is built on the plugin's own context, not inside the
  // injected UI scope: a scope created for a fixed dependency set may not spawn a
  // further injection, and failing that way takes the whole browser entry down.
  const skills = new TeamSkillsController(ctx)
  const cardPatches = new CardPatchesController(ctx)
  const disposeCardBadges = registerAgentCardBadgeAdapters(ctx)
  const ui = ctx.inject(
    ['remote.teamPresets', 'slots', 'locale', 'configForms', 'remote.session', 'remote.settings', 'sessions', 'uiWorkspace'],
    scope => registerUi(scope, skills, cardPatches),
  )
  try {
    await ui
  } catch (error: unknown) {
    await ui.dispose()
    await disposeCardBadges()
    await disposeRemote()
    throw error
  }
  return async () => { await ui.dispose(); await disposeCardBadges(); await disposeRemote() }
}

/**
 * Register the Settings page and the composer control over one shared Team
 * state, so an edit on the page and a selection in the composer cannot
 * disagree about the settings document.
 * @param ctx - the browser plugin context, with the Team Remote mounted.
 */
/**
 * Open one member's conversation from the roster, the way the rc.1 header action
 * did: resolve the Team Lead Session, then route to that member's child Session.
 * @param ctx - the injected browser scope.
 * @param sessionId - the Session the roster was opened from.
 * @param childSessionId - the member Session to open.
 */
function openTeammateOf(ctx: ClientContext): (sessionId: SessionId, childSessionId: SessionId) => void {
  return (sessionId, childSessionId) => {
    const address = ctx.sessions.binding(sessionId)?.session.getSnapshot().subagent?.address
    const parentSessionId = address?.parentSessionId ?? sessionId
    ctx.uiWorkspace.openSession({ parentSessionId, childSessionId, mode: 'continuable' })
  }
}

function registerUi(ctx: ClientContext, skills: TeamSkillsController, cardPatches: CardPatchesController): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'agent-team-presets: dictionaries')

  const controller = new TeamPresetsController(ctx)
  // The management panel drives the Host service; if the deployment ships no
  // store the controller reports that instead of pretending the library is empty.
  ctx.effect(() => () => { skills.dispose() }, 'agent-team-presets: skills controller')
  ctx.effect(() => () => { cardPatches.dispose() }, 'agent-team-presets: card patches controller')
  ctx.effect(() => () => { controller.dispose() }, 'agent-team-presets: form subscription')
  controller.loadCatalogue()
  for (const event of CATALOGUE_INVALIDATIONS) {
    ctx.effect(
      () => ctx.remote.$on(event, () => { controller.refreshCatalogue() }),
      `agent-team-presets: ${event} invalidations`,
    )
  }

  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: TEAM_PRESETS_NS,
    order: 25,
    label: () => t('nav'),
    locale: NS,
    inject: () => ({ ...controller.inject(), skills, cardPatches }),
  }, TeamPresetsSection)), 'agent-team-presets: settings page')

  // The Agent Teams roster draws each captain and member card with the color
  // this Team configures; the roster owns the registry, this plugin answers it.
  //
  // That registry is a deployment extension, not part of official rc.2, so the
  // service has no Context declaration to read through: the cast below is the
  // whole extension boundary. `inject` still waits for the service, so a
  // deployment that ships the extension gets the colors and one that does not
  // simply never runs this registration and keeps the roster's own colors.
  ctx.inject(['agentTeamAppearance'], (scope) => {
    const registry = (scope as unknown as { agentTeamAppearance: RosterAppearanceRegistry }).agentTeamAppearance
    scope.effect(() => registry.register((sessionId) => {
      const state = controller.store.getSnapshot()
      return teamAppearance(state.teams, state.selections, sessionId)
    }), 'agent-team-presets: roster appearance')
  })

  // Same place the rc.1 official Team action occupied: the header actions strip,
  // ahead of the other action buttons, with its icon and roster popover. Only the
  // data source differs — rc.2 removed the Team projection it used to read.
  const openTeammate = openTeammateOf(ctx)
  ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'agent-team',
    order: -20,
    locale: NS,
    inject: () => ({
      roster: (sessionId: string) => controller.readRoster(sessionId),
      openTeammate: (sessionId: Parameters<typeof openTeammate>[0], childSessionId: Parameters<typeof openTeammate>[1]) => {
        openTeammate(sessionId, childSessionId)
      },
    }),
  }, TeamRosterAction)), 'agent-team-presets: header roster')

  // The advisor's own transcript row. `tool.call.toolview` is a keyed slot
  // dispatched by wire tool name, so claiming `consult_advisor` replaces the
  // generic tool row for this one tool and leaves every other row alone. A
  // consultation is the one call in a Session whose whole point is that it
  // blocks the Agent while another model answers, which the generic row cannot
  // express.
  ctx.effect(() => ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: ADVISOR_TOOLVIEW_KEY,
    locale: ADVISOR_TOOLVIEW_LOCALE,
  }, AdvisorToolRow)), 'agent-team-presets: advisor tool row')

  ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'agent-team-presets',
    order: 10,
    locale: NS,
    inject: () => ({ ...controller.inject(), skills }),
  }, ComposerTeamSelect)), 'agent-team-presets: composer control')

  // The model menu's Advisory gate sits directly after the official Agent
  // teamwork entry, which is the list this row continues. The official entry
  // registers without an explicit order, so a positive order places this row
  // after it and before any later entry.
  //
  // The menu is two-level: the options list holds navigable rows, and a row with
  // settings opens its own pane. The gate is therefore registered twice — the
  // summary row that opens it, and the pane that holds the switch — matching how
  // the official Agent-teamwork entry is built, so the two read as one list.
  const advisoryInject = (sessionId: string): AdvisoryModeToggleInjected & TeamPresetsInjected => ({
    ...controller.inject(),
    requestAdvisoryEnabled: async (enabled) => {
      const target = String(sessionId)
      await controller.setAdvisoryEnabled(target, enabled)
      // The store is the Host-confirmed value, so the answer comes from what
      // was actually stored rather than from the call having returned.
      const landed = controller.store.getSnapshot().advisorySessions.includes(target) === enabled
      return landed ? null : t('advisorySaveFailed')
    },
  })
  ctx.effect(() => ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
    name: 'conversation.input.model.options',
    id: ADVISORY_PANE_KEY,
    order: 10,
    locale: NS,
    inject: advisoryInject,
  }, AdvisoryModeToggle)), 'agent-team-presets: advisory gate row')
  ctx.effect(() => ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
    name: 'conversation.input.model.pane',
    key: ADVISORY_PANE_KEY,
    locale: NS,
    inject: advisoryInject,
  }, AdvisoryModePane)), 'agent-team-presets: advisory gate pane')
}
