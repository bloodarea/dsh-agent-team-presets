/**
 * The Agent Team presets settings page: three stacked pages — the Team list,
 * one Team's roster, and one captain or member — with a shared save footer.
 */

import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the settings shell's `settings.section` declaration.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { TeamAgentView } from './TeamAgentView.tsx'
import { TeamEditorView } from './TeamEditorView.tsx'
import { TeamCategoryManager } from './TeamCategoryManager.tsx'
import type { AgentSlot } from './TeamEditorView.tsx'
import { TeamImportDialog } from './TeamImportDialog.tsx'
import { TeamListView } from './TeamListView.tsx'
import { TeamSkillsView } from './TeamSkillsView.tsx'
import { CardPatchView } from './CardPatchView.tsx'
import { AdvisorSettingsView } from './AdvisorSettingsView.tsx'
import { BUILTIN_TEAM_IDS } from '../builtin-teams.ts'
import { defaultImportResolution, executionStateOf, unnamedTeamsOf } from './team-presets-controller.ts'
import type {
  ExternalUpdateNotice, TeamPresetImportPlan, TeamPresetsInjected,
} from './team-presets-controller.ts'
import { downloadPresetText, presetFileName, readPresetFile } from './preset-file.ts'
import { DEFAULTS_NOTICE_KEYS, DISCLOSURE_NOTICE_KEYS, EXECUTION_NOTICE_KEYS, FORM_ISSUE_KEYS, IMPORT_FAILURE_KEYS, selectionFailureText } from './locales.ts'
import type { TeamPresetsLocaleKey } from './locales.ts'
import type { TeamAgentPreset, TeamCaptainPreset, TeamPreset } from '../types.ts'
import css from './TeamPresetsSection.module.css'

const noSkillUpdates = () => () => {}
const noSkillSnapshot = () => undefined

/**
 * One tab in the section's own tab bar.
 * @param props - active state, panel association, handlers, and label.
 * @returns the tab button.
 */
function TabButton(props: {
  readonly active: boolean
  readonly id: string
  readonly panelId: string
  readonly onClick: () => void
  readonly onKeyDown: React.KeyboardEventHandler<HTMLButtonElement>
  readonly children: string
}): React.ReactElement {
  return (
    <button
      id={props.id}
      type="button"
      role="tab"
      aria-selected={props.active}
      aria-controls={props.panelId}
      tabIndex={props.active ? 0 : -1}
      onClick={props.onClick}
      onKeyDown={props.onKeyDown}
      style={{
        background: 'none',
        border: 'none',
        borderBottom: props.active ? '2px solid currentColor' : '2px solid transparent',
        padding: '6px 10px',
        marginBottom: -1,
        fontWeight: props.active ? 600 : 400,
        opacity: props.active ? 1 : 0.65,
        color: 'inherit',
        cursor: 'pointer',
      }}
    >{props.children}</button>
  )
}

/** Complete props of the settings page. */
export type TeamPresetsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.agentTeamPresets'>
  & InjectFace<TeamPresetsInjected>

/**
 * Keep the fields a captain owns out of one shared editor patch.
 *
 * The one-agent page reports both slots' edits through the route-bearing member
 * patch, so the captain branch drops the route members it never renders.
 * @param patch - the edit reported by the one-agent page.
 * @returns the same edit restricted to the captain's own fields.
 */
function captainPatch(patch: Partial<TeamAgentPreset>): Partial<TeamCaptainPreset> {
  const { name, color, description, toolMode, tools, systemPrompt } = patch
  return {
    ...name === undefined ? {} : { name },
    ...color === undefined ? {} : { color },
    ...description === undefined ? {} : { description },
    ...toolMode === undefined ? {} : { toolMode },
    ...tools === undefined ? {} : { tools },
    ...systemPrompt === undefined ? {} : { systemPrompt },
  }
}

/** Which of the three pages is showing. */
type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'team'; readonly teamId: string }
  | { readonly kind: 'agent'; readonly teamId: string; readonly slot: AgentSlot }
  | { readonly kind: 'categories' }

type SettingsTab = 'teams' | 'skills' | 'links' | 'advisors' | 'global'

/**
 * Read one coordinated external update as the footer's status sentences.
 *
 * The saved version wins silently, so the line names what the Host rewrote,
 * added, and deleted, and says a staged edit was replaced or dropped only for
 * the Teams where one really was.
 * @param notice - what the coordination adopted, added, and removed.
 * @param t - the page's locale reader.
 * @returns the sentences the footer shows.
 */
function externalUpdateText(notice: ExternalUpdateNotice, t: TeamPresetsSectionProps['t']): string {
  const parts: string[] = []
  if (notice.teams.length > 0) {
    parts.push(notice.teams.length === 1
      ? t('externalUpdateOne', { team: notice.teams[0] ?? '' })
      : t('externalUpdateMany', { count: notice.teams.length, teams: notice.teams.join(', ') }))
    if (notice.overridden.length > 0) {
      parts.push(notice.overridden.length === 1
        ? t('externalUpdateOverriddenOne', { team: notice.overridden[0] ?? '' })
        : t('externalUpdateOverriddenMany', {
          count: notice.overridden.length,
          teams: notice.overridden.join(', '),
        }))
    }
  }
  if (notice.added.length > 0) {
    parts.push(notice.added.length === 1
      ? t('externalAddedOne', { team: notice.added[0] ?? '' })
      : t('externalAddedMany', { count: notice.added.length, teams: notice.added.join(', ') }))
  }
  if (notice.removed.length > 0) {
    parts.push(notice.removed.length === 1
      ? t('externalRemovedOne', { team: notice.removed[0] ?? '' })
      : t('externalRemovedMany', { count: notice.removed.length, teams: notice.removed.join(', ') }))
    if (notice.removedEdited.length > 0) {
      parts.push(notice.removedEdited.length === 1
        ? t('externalRemovedEditedOne', { team: notice.removedEdited[0] ?? '' })
        : t('externalRemovedEditedMany', {
          count: notice.removedEdited.length,
          teams: notice.removedEdited.join(', '),
        }))
    }
  }
  return parts.join(' ')
}

/**
 * Describe the combination the next brand-new Session will start on.
 *
 * Named roles are resolved against the stored Teams so the line reads as the
 * names the user chose, and a Team or member deleted since then still shows its
 * identity instead of vanishing: the next Session starts without it, and saying
 * so is what tells the user to pick again.
 * @param t - the page's locale reader.
 * @param reuse - whether the reuse setting is on.
 * @param last - the recorded combination, when one exists.
 * @param teams - the stored Teams, for resolving names.
 * @returns the sentence to show, or an empty string when there is nothing to say.
 */
function reuseSummaryText(
  t: TeamPresetsSectionProps['t'],
  reuse: boolean | undefined,
  last: { readonly enabled: boolean; readonly teamId: string; readonly roleId: string } | undefined,
  teams: readonly TeamPreset[],
): string {
  if (reuse !== true) return ''
  if (last === undefined || !last.enabled) return t('reuseNextOff')
  if (last.teamId === '') return t('reuseNext', { value: t('reuseNone') })
  const team = teams.find(entry => entry.id === last.teamId)
  const teamName = team === undefined ? last.teamId : team.name.trim() === '' ? team.id : team.name.trim()
  const member = team?.members.find(entry => entry.id === last.roleId)
  if (last.roleId === '' || member === undefined) return t('reuseNext', { value: teamName })
  const memberName = member.name.trim() === '' ? (member.id ?? '') : member.name.trim()
  return t('reuseNext', { value: `${teamName} · ${memberName}` })
}

/**
 * Render the Team preset settings page.
 * @param props - page state, the page's locale reader, and the editing actions.
 * @returns the current page and the shared save footer.
 */
export function TeamPresetsSection(props: TeamPresetsSectionProps) {
  const { t } = props
  const state = props.useTeamPresets(snapshot => snapshot)
  const [view, setView] = useState<View>({ kind: 'list' })
  const tabsId = useId()
  const [selectedTab, setTab] = useState<SettingsTab>('teams')
  const [importError, setImportError] = useState<TeamPresetsLocaleKey | undefined>(undefined)
  const [importPlan, setImportPlan] = useState<TeamPresetImportPlan | undefined>(undefined)
  // Each inspection replaces the pending dialog, whose choices must not survive it.
  const [importGeneration, setImportGeneration] = useState(0)
  const { refreshCatalogue, skills } = props
  const skillState = useSyncExternalStore(skills?.subscribe ?? noSkillUpdates, skills?.getSnapshot ?? noSkillSnapshot)
  const importAssets = skillState?.status === 'ready' ? skillState.library?.assets : undefined
  // The settings shell mounts only the active section, so this runs on every
  // open: a route the deployment gained while the client was running must be
  // offered without a reload. The inject face is cached per registration, so
  // the reference is stable and the effect does not re-run per render.
  useEffect(() => { refreshCatalogue() }, [refreshCatalogue])

  const availableTabs: { id: SettingsTab; label: TeamPresetsLocaleKey }[] = [{ id: 'teams', label: 'tabTeams' }]
  if (skills !== undefined) availableTabs.push({ id: 'skills', label: 'tabSkills' })
  if (props.cardPatches !== undefined) availableTabs.push({ id: 'links', label: 'tabLinks' })
  availableTabs.push({ id: 'advisors', label: 'tabAdvisors' }, { id: 'global', label: 'tabGlobal' })

  const tab = availableTabs.some(({ id }) => id === selectedTab) ? selectedTab : 'teams'
  const tabId = (id: SettingsTab) => `${tabsId}-tab-${id}`
  const panelId = (id: SettingsTab) => `${tabsId}-panel-${id}`
  const panelProps = { id: panelId(tab), role: 'tabpanel', 'aria-labelledby': tabId(tab) }
  const tabs = (
    <div role="tablist" aria-label={t('title')} className={css.tabs}>
      {availableTabs.map(({ id, label }, index) => (
        <TabButton
          key={id}
          id={tabId(id)}
          panelId={panelId(id)}
          active={tab === id}
          onClick={() => { setTab(id) }}
          onKeyDown={(event) => {
            const count = availableTabs.length
            let nextIndex: number
            switch (event.key) {
              case 'ArrowRight': nextIndex = (index + 1) % count; break
              case 'ArrowLeft': nextIndex = (index - 1 + count) % count; break
              case 'Home': nextIndex = 0; break
              case 'End': nextIndex = count - 1; break
              default: return
            }
            const next = availableTabs[nextIndex]
            if (next === undefined) return
            event.preventDefault()
            setTab(next.id)
            event.currentTarget.ownerDocument.getElementById(tabId(next.id))?.focus()
          }}
        >{t(label)}</TabButton>
      ))}
    </div>
  )

  // A section the shared form refused stays readable through the describe
  // mirror, but nothing may be edited against it: the save would be refused the
  // same way the selection write was, and offering the edit would be a second
  // silent failure.
  const disabled = !state.writable || state.formIssue !== undefined

  if (tab === 'advisors') {
    // The advisor page has nothing to do with the Team draft: its edits are
    // written one field at a time, so it renders outside the staged-Team footer
    // entirely and reports its own write status.
    return (
      <div className={css.section}>
        {tabs}
        <div {...panelProps} className={css.page}>
          {state.status !== 'ready' ? (
            <p className={css.empty} role="status">
              {state.formIssue === undefined
                ? (state.status === 'loading' ? t('sectionLoading') : t('unavailable'))
                : t(FORM_ISSUE_KEYS[state.formIssue])}
            </p>
          ) : (
            <AdvisorSettingsView
              advisors={state.advisors}
              advisorsSupported={state.advisorsSupported}
              mode={state.advisoryMode}
              write={state.advisorWrite}
              pending={state.advisorPending}
              settingWrite={state.advisorySettingWrite}
              settingPending={state.advisorySettingPending}
              providers={state.providers}
              catalogue={state.catalogue}
              cataloguePartial={state.cataloguePartial}
              loadCatalogue={() => { props.loadCatalogue() }}
              disabled={disabled}
              t={t as unknown as Parameters<typeof AdvisorSettingsView>[0]['t']}
              onEntry={(kind, patch) => { void props.setAdvisorEntry(kind, patch) }}
              onMode={(mode) => { void props.setAdvisoryMode(mode) }}
            />
          )}
        </div>
      </div>
    )
  }

  if (tab === 'skills' && skills !== undefined) {
    return (
      <div className={css.section}>
        {tabs}
        <div {...panelProps}>
          <TeamSkillsView controller={skills} t={t as unknown as Parameters<typeof TeamSkillsView>[0]['t']} />
        </div>
      </div>
    )
  }

  if (tab === 'links' && props.cardPatches !== undefined) {
    return (
      <div className={css.section}>
        {tabs}
        <div {...panelProps}>
          <CardPatchView controller={props.cardPatches} t={t} />
        </div>
      </div>
    )
  }

  const watchdogStatusId = `${tabsId}-watchdog-status`
  if (state.status !== 'ready') {
    // The status line names the condition instead of showing one "unavailable"
    // for all of them: a page with no Host document, a deployment that serves
    // no Team section, and a section this client refused to decode are three
    // different problems with three different owners.
    const issue = state.formIssue === undefined ? undefined : t(FORM_ISSUE_KEYS[state.formIssue])
    return (
      <div className={css.section}>
        {tabs}
        <div {...panelProps} tabIndex={tab === 'global' ? 0 : undefined} aria-describedby={tab === 'global' ? watchdogStatusId : undefined}>
          <p id={watchdogStatusId} className={css.empty} role="status">{issue ?? (state.status === 'loading' ? t('sectionLoading') : t('unavailable'))}</p>
        </div>
      </div>
    )
  }

  if (tab === 'global') {
    const reuseSwitchId = `${tabsId}-reuse-switch`
    const reuseDescriptionId = `${tabsId}-reuse-description`
    const reuseStatusId = `${tabsId}-reuse-status`
    const reuseSaving = state.reuseLastWrite === 'saving'
    const reuseSummary = reuseSummaryText(t, state.reuseLastSelection, state.lastTeamUse, state.teams)
    const reuseStatus = state.formIssue !== undefined ? t(FORM_ISSUE_KEYS[state.formIssue])
      : state.reuseLastSelection === undefined ? t('reuseUnavailable')
      : !state.writable ? t('readOnly')
      : reuseSaving ? t('saving')
      : state.reuseLastWrite === 'saved' ? t('reuseSaved')
      : state.reuseLastWrite === 'failed' ? t('reuseSaveFailed')
      : ''
    const switchId = `${tabsId}-watchdog-switch`
    const descriptionId = `${tabsId}-watchdog-description`
    const { watchdogEnabled, watchdogWrite } = state
    const saving = watchdogWrite === 'saving'
    const panelFocusable = disabled || watchdogEnabled === undefined
    const status = state.formIssue !== undefined ? t(FORM_ISSUE_KEYS[state.formIssue])
      : watchdogEnabled === undefined ? t('watchdogUnavailable')
      : !state.writable ? t('readOnly')
      : saving ? t('saving')
      : watchdogWrite === 'saved' ? t('watchdogSaved')
      : watchdogWrite === 'failed' ? t('watchdogSaveFailed')
      : ''
    return (
      <div className={css.section}>
        {tabs}
        <div {...panelProps} className={css.page} tabIndex={panelFocusable ? 0 : undefined} aria-describedby={panelFocusable ? watchdogStatusId : undefined}>
          <div className={css.card}>
            <div className={css.cardHead}>
              {watchdogEnabled === undefined ? (
                <span className={css.cardTitle}>{t('watchdogLabel')}</span>
              ) : (
                <>
                  <label htmlFor={switchId} className={css.cardTitle}>{t('watchdogLabel')}</label>
                  <button
                    id={switchId}
                    type="button"
                    role="switch"
                    aria-checked={watchdogEnabled}
                    aria-describedby={`${descriptionId} ${watchdogStatusId}`}
                    aria-disabled={saving || undefined}
                    disabled={disabled}
                    className={css.watchdogSwitch}
                    onClick={() => { if (!saving) void props.setWatchdogEnabled(!watchdogEnabled) }}
                  >
                    <span className={css.watchdogSwitchThumb} />
                  </button>
                </>
              )}
            </div>
            <div>
              <p id={descriptionId} className={css.intro}>{t('watchdogDescription')}</p>
              <div id={watchdogStatusId} role="status" className={watchdogWrite === 'failed' ? css.warn : css.intro}>{status}</div>
            </div>
          </div>
          <div className={css.card}>
            <div className={css.cardHead}>
              {state.reuseLastSelection === undefined ? (
                <span className={css.cardTitle}>{t('reuseLabel')}</span>
              ) : (
                <>
                  <label htmlFor={reuseSwitchId} className={css.cardTitle}>{t('reuseLabel')}</label>
                  <button
                    id={reuseSwitchId}
                    type="button"
                    role="switch"
                    aria-checked={state.reuseLastSelection}
                    aria-describedby={`${reuseDescriptionId} ${reuseStatusId}`}
                    aria-disabled={reuseSaving || undefined}
                    disabled={disabled}
                    className={css.watchdogSwitch}
                    onClick={() => { if (!reuseSaving) void props.setReuseLastSelection(!state.reuseLastSelection) }}
                  >
                    <span className={css.watchdogSwitchThumb} />
                  </button>
                </>
              )}
            </div>
            <div>
              <p id={reuseDescriptionId} className={css.intro}>{t('reuseDescription')}</p>
              {reuseSummary === '' ? null : <p className={css.intro}>{reuseSummary}</p>}
              <div id={reuseStatusId} role="status" className={state.reuseLastWrite === 'failed' ? css.warn : css.intro}>{reuseStatus}</div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const teamList = state.teams
  // The install pass never re-adds a preset it once offered, so an empty shipped
  // set is a state this page must explain rather than hide. Counting only the
  // complete case keeps the hint off the page for a reader who deleted one Team.
  const heldIds = new Set(teamList.map(entry => entry.id))
  const missingBuiltins = BUILTIN_TEAM_IDS.every(id => !heldIds.has(id)) ? BUILTIN_TEAM_IDS.length : 0
  // Only the team and agent views address a Team; the categories page stands alone.
  const addressed = view.kind === 'team' || view.kind === 'agent' ? view.teamId : undefined
  const found = addressed === undefined ? undefined : teamList.find(entry => entry.id === addressed)
  // A deleted Team or member drops the page back to the level that still exists.
  const active: View = addressed === undefined || found !== undefined ? view : { kind: 'list' }
  const team = found
  const teamIndex = team === undefined ? -1 : teamList.indexOf(team)

  const openTeam = (teamId: string): void => { setView({ kind: 'team', teamId }) }
  const openAgent = (teamId: string, slot: AgentSlot): void => { setView({ kind: 'agent', teamId, slot }) }

  /**
   * Read one chosen document, then stage it or ask about the names it collides with.
   * @param file - the document the user chose.
   */
  async function importDocument(file: File): Promise<void> {
    const inspection = props.inspectImport(await readPresetFile(file))
    if (!inspection.ok) {
      setImportPlan(undefined)
      setImportError(IMPORT_FAILURE_KEYS[inspection.reason])
      return
    }
    setImportError(undefined)
    const resolution = defaultImportResolution(inspection.plan)
    const preview = props.previewImport(inspection.plan, resolution, importAssets)
    // A rewritten summon target is something the reader has to SEE before the Team
    // is staged: a name that cannot be its target would otherwise only show up as a
    // teammate the captain cannot reach. That makes the dialog necessary even when
    // there is no name collision and no skill row to review — the common case for a
    // document whose role names are in another script.
    if (inspection.plan.targetIndex === undefined && preview.length === 0 && inspection.plan.targetRewrites.length === 0) {
      setImportPlan(undefined)
      openTeam(props.applyImport(inspection.plan, resolution))
      return
    }
    setImportGeneration(generation => generation + 1)
    setImportPlan(inspection.plan)
    if (preview.length > 0) void skills?.refresh()
  }

  /**
   * Write one Team out as a shareable document.
   * @param teamId - the Team the user chose to export.
   */
  function exportDocument(teamId: string): void {
    const index = teamList.findIndex(entry => entry.id === teamId)
    const team = index < 0 ? undefined : teamList[index]
    const text = index < 0 ? undefined : props.exportTeam(index)
    if (team === undefined || text === undefined) return
    downloadPresetText(presetFileName(team), text)
  }

  // The page promises when a save takes effect, so the footer reports the
  // execution state of the Team being edited — never a state it cannot support.
  const execution = team === undefined ? undefined : executionStateOf(state, team.id)
  // Host disclosures about how the applied Team runs — for example that a strict
  // custom policy replaced this Session's PTC presentation. One the page cannot
  // translate is shown verbatim rather than hidden.
  const disclosures = team === undefined || state.execution !== 'ready'
    ? []
    : state.executions.find(row => row.teamId === team.id)?.notes ?? []
  // The notice container is bordered, so an empty one would draw a stray box.
  const hasFooterNotes = execution !== undefined
    || disclosures.length > 0
    || state.failed
    || state.formIssue !== undefined
    || state.externalUpdate !== undefined
    || state.defaults !== undefined
    || state.dirty
  // An unnamed Team has no identity anywhere it is shown — the list falls back to
  // its id, so do the composer and this page's own breadcrumb. The save is
  // withheld and the offender is named rather than letting an id leak into the UI.
  const unnamedTeams = unnamedTeamsOf(teamList)
  const categoriesForList = state.categories
  const memberSlot = active.kind === 'agent' && active.slot !== 'captain' ? active.slot : undefined
  const agent = team === undefined || active.kind !== 'agent'
    ? undefined
    : active.slot === 'captain' ? team.captain : team.members[active.slot]

  return (
    <div className={css.section}>
      {tabs}
      <div {...panelProps} className={css.page}>
        {active.kind === 'categories' && (
          <TeamCategoryManager
            categories={state.categories}
            teamCategories={state.teamCategories}
            disabled={disabled}
            t={t}
            onBack={() => { setView({ kind: 'list' }) }}
            onAdd={(name) => { void props.addCategory(name) }}
            onRename={(id, name) => { void props.renameCategory(id, name) }}
            onMove={(id, delta) => { void props.moveCategory(id, delta) }}
            onRemove={(id) => { void props.removeCategory(id) }}
          />
        )}

        {active.kind === 'list' && (
          <TeamListView
            teams={teamList}
            t={t}
            disabled={disabled}
            importError={importError}
            categories={categoriesForList}
            onManageCategories={() => { setView({ kind: 'categories' }) }}
            missingBuiltins={missingBuiltins}
            teamCategories={state.teamCategories}
            onOpen={openTeam}
            onCreate={() => { openTeam(props.createTeam()) }}
            onImport={(file) => { void importDocument(file) }}
            onExport={exportDocument}
            onRestoreDefaults={() => {
              props.restoreDefaults()
              void props.skills?.restoreBuiltinBindings()
            }}
            onDuplicate={(teamId) => {
              const index = teamList.findIndex(entry => entry.id === teamId)
              if (index < 0) return
              const created = props.duplicateTeam(index)
              if (created !== undefined) openTeam(created)
            }}
            onDelete={(teamId) => {
              const index = teamList.findIndex(entry => entry.id === teamId)
              if (index >= 0) props.removeTeam(index)
              setView({ kind: 'list' })
            }}
          />
        )}

        {active.kind === 'team' && team !== undefined && (
          <TeamEditorView
            team={team}
            providers={state.providers}
            t={t}
            disabled={disabled}
            onBack={() => { setView({ kind: 'list' }) }}
            onPatch={(patch) => { props.patchTeam(teamIndex, patch) }}
            onOpenAgent={(slot) => { openAgent(team.id, slot) }}
            onAddMember={() => {
              props.addMember(teamIndex)
              openAgent(team.id, team.members.length)
            }}
            onRemoveMember={(index) => { props.removeMember(teamIndex, index) }}
            categories={categoriesForList}
            categoryId={(state.teamCategories ?? []).find(row => row.teamId === team.id)?.categoryId ?? ''}
            onSetCategory={(categoryId) => { void props.setCategory(team.id, categoryId) }}
          />
        )}

        {active.kind === 'agent' && team !== undefined && agent !== undefined && (
          <TeamAgentView
            agent={agent}
            role={active.slot === 'captain' ? 'captain' : 'member'}
            teamName={team.name === '' ? team.id : team.name}
            providers={state.providers}
            tools={state.tools}
            toolCatalogue={state.toolCatalogue}
            cataloguePartial={state.cataloguePartial}
            catalogueFailed={state.catalogue === 'error'}
            t={t}
            disabled={disabled}
            {...props.skills === undefined ? {} : { skills: props.skills }}
            teamId={team.id}
            roleId={active.slot === 'captain' ? 'captain' : (memberSlot === undefined ? '' : (team.members[memberSlot]?.id ?? team.members[memberSlot]?.name ?? ''))}
            onBack={() => { openTeam(team.id) }}
            onChange={(patch) => {
              if (active.slot === 'captain') props.patchCaptain(teamIndex, captainPatch(patch))
              else props.patchMember(teamIndex, active.slot, patch)
            }}
            {...memberSlot === undefined ? {} : {
              onDelete: () => {
                props.removeMember(teamIndex, memberSlot)
                openTeam(team.id)
              },
            }}
          />
        )}
      </div>

      {importPlan === undefined ? null : (
        <TeamImportDialog
          key={importGeneration}
          plan={importPlan}
          t={t}
          previewSkills={resolution => props.previewImport(importPlan, resolution, importAssets)}
          onCancel={() => { setImportPlan(undefined) }}
          onConfirm={(resolution) => {
            const created = props.applyImport(importPlan, resolution)
            setImportPlan(undefined)
            openTeam(created)
          }}
        />
      )}

      <footer className={css.footer}>
        {hasFooterNotes ? (
        <div className={css.footerNotes}>
          {execution === undefined ? null : (
            <span className={css.footerNote} role="status">
              {t(EXECUTION_NOTICE_KEYS[execution])}
              {execution === 'busy' ? ` ${t('executionBusyShared')}` : ''}
            </span>
          )}
          {disclosures.map(disclosure => (
            <span key={disclosure} className={css.footerNote} role="status">
              {DISCLOSURE_NOTICE_KEYS[disclosure] === undefined ? disclosure : t(DISCLOSURE_NOTICE_KEYS[disclosure])}
            </span>
          ))}
          {state.failed ? <span className={css.warn} role="status">{t('saveFailed')}</span> : null}
          {state.formIssue === undefined ? null : (
            <span className={css.warn} role="status">{t(FORM_ISSUE_KEYS[state.formIssue])}</span>
          )}
          {state.selectionFailure === undefined ? null : (
            <span className={css.warn} role="status">{selectionFailureText(state.selectionFailure, t)}</span>
          )}
          {unnamedTeams.length === 0 ? null : (
            <span className={css.warn} role="status">
              {t('teamNameRequired', { teams: unnamedTeams.map(entry => entry.id).join(', ') })}
            </span>
          )}
          {state.externalUpdate === undefined ? null : (
            <span className={css.warn} role="status">{externalUpdateText(state.externalUpdate, t)}</span>
          )}
          {state.defaults === undefined ? null : (
            <span className={css.footerNote} role="status">{t(DEFAULTS_NOTICE_KEYS[state.defaults])}</span>
          )}
          {state.dirty ? <span className={css.footerNote}>{t('unsaved')}</span> : null}
        </div>
        ) : null}
        <div className={css.footerActions}>
          <Button
            size="sm"
            variant="ghost"
            disabled={!state.dirty || state.saving}
            onClick={() => { props.discard() }}
          >
            {t('discard')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!state.dirty || state.saving || disabled || unnamedTeams.length > 0}
            onClick={() => { void props.save() }}
          >
            {state.saving ? t('saving') : t('save')}
          </Button>
        </div>
      </footer>
    </div>
  )
}
