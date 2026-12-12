/**
 * The composer's Team control: pick the Team preset that leads this Session, or
 * hover a Team to talk to one of its members on its own.
 *
 * It sits in the composer tool row after the permission control.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, FocusEvent } from 'react'
import { IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the conversation slot declarations and the session seat.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: declares the deployment's `agentTeam` session projection this
// control follows, so the picker hides exactly while official Team mode is off.
import type {} from '@deepseek-ai/dsh-agent-team/types'
import { selectedMember, selectedRoleId, selectedTeam } from '../presets.ts'
import { TEAM_SERIES } from '../team-catalog.ts'
import { matchTeam, orderedCategories, queryTokens, teamOrigin } from '../team-search.ts'
import { groupTeams, matchesCategoryFilter } from './team-grouping.ts'
import type { TeamAgentPreset, TeamPreset, TeamSeries } from '../types.ts'
import type { ProviderChoice, TeamPresetsInjected } from './team-presets-controller.ts'
import type { TeamSkillsState } from './team-skills-controller.ts'
import { FORM_ISSUE_KEYS, selectionFailureText, skillLabel } from './locales.ts'
import css from './ComposerTeamSelect.module.css'

/** The empty library state a build without a Team Skill service reports. */
const NO_SKILL_STATE: TeamSkillsState = {
  status: 'unavailable',
  library: undefined,
  selectedId: undefined,
  detail: undefined,
  busy: false,
  message: undefined,
  failed: false,
  issue: undefined,
  file: undefined,
  fileText: undefined,
  scan: undefined,
  canOpenScanFolder: false,
  scanFolderPath: undefined,
  scanFolderNotice: undefined,
}
/** Subscription used when this build composes no Team Skill library. */
const NO_SKILL_UPDATES = (): (() => void) => () => {}
/** Snapshot reader used when this build composes no Team Skill library. */
const readNoSkillState = (): TeamSkillsState => NO_SKILL_STATE

/** How long the member panel survives while the pointer crosses the gap to it. */
const PANEL_GRACE_MS = 140
/** Gap between the picker and the panel, matching the dock's CSS gap. */
const PANEL_GAP_PX = 8
/** Space kept between the panel and the viewport edge before it flips sides. */
const PANEL_VIEWPORT_MARGIN_PX = 8

/**
 * Role identity a binding uses for the captain slot.
 *
 * The shipped captain carries its own workflow skills, so the panel reads that
 * slot too. It mirrors the Host's own sentinel rather than a member's id: the
 * captain slot is not a member and is addressed by this name in every binding.
 */
const CAPTAIN_ROLE = 'captain'

/** Complete props derived from the composer slot and the shared Team state. */
export type ComposerTeamSelectProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'settings.agentTeamPresets'>
  & InjectFace<TeamPresetsInjected>

/**
 * Render one member's configured route as `provider · model`.
 *
 * An empty provider and model is the Session route, which the caller renders
 * with its own locale key. A provider or model the catalogue no longer lists
 * still shows its stored identity, so a row never claims a route it cannot name.
 * @param providers - provider choices the catalogue currently offers.
 * @param member - the member whose route to render.
 * @returns the route label, or undefined when the member follows the Session.
 */
function memberRouteLabel(providers: readonly ProviderChoice[], member: TeamAgentPreset): string | undefined {
  // The Host only selects a route when BOTH ids are present; a half-configured
  // pair therefore runs on the Session model, and the panel must say so.
  if (member.provider.trim() === '' || member.model.trim() === '') return undefined
  const provider = providers.find(entry => entry.id === member.provider)
  const model = provider?.models.find(entry => entry.id === member.model)
  const parts = [provider?.name ?? member.provider, model?.name ?? member.model].filter(part => part.trim() !== '')
  return parts.length === 0 ? undefined : parts.join(' · ')
}

/** Stable tag palette index for one skill id, so a skill keeps its colour. */
function skillTagStyle(skillId: string): CSSProperties {
  let hash = 0
  for (let index = 0; index < skillId.length; index += 1) {
    hash = (hash * 31 + skillId.charCodeAt(index)) % 360
  }
  return {
    background: `hsl(${hash} 70% 93%)`,
    borderColor: `hsl(${hash} 55% 82%)`,
    color: `hsl(${hash} 45% 32%)`,
  }
}

/**
 * Render the composer's Team picker.
 * @param props - the Session identity, the page's locale reader, and the selection writers.
 * @returns the Team trigger, the picker with its member panel, and a notice when the last selection write failed.
 */
export function ComposerTeamSelect(props: ComposerTeamSelectProps) {
  const { t, sessionId } = props
  const state = props.useTeamPresets(snapshot => snapshot)
  // The official Team-mode switch lives in the model menu. Team presets pick
  // members through the subagent runtime, so the switch is the product's answer
  // to "may this Session run a Team at all": while it is off, the control that
  // would apply one is not offered. A deployment that composes no Team service
  // publishes no projection, and then nothing else can gate the control.
  const teamMode = props.useProjection('agentTeam')
  // Team Skills bound to a member's role are what that member can load, so the
  // panel offering a one-to-one chat names them; a bound skill is otherwise
  // invisible until the member's first turn.
  const skills = props.skills
  const skillsState = useSyncExternalStore(
    skills?.subscribe ?? NO_SKILL_UPDATES,
    skills?.getSnapshot ?? readNoSkillState,
  )
  const [open, setOpen] = useState(false)
  // The Team whose member panel is showing: a hover or a keyboard focus keeps it
  // up while the pointer crosses the gap between the picker and the panel.
  const [hoverTeamId, setHoverTeamId] = useState<string | undefined>(undefined)
  // Where the panel opens: beside the picker by default, flipped to its left
  // when the right side would overflow, and over the picker when neither side
  // has room for it.
  const [panelPlacement, setPanelPlacement] = useState<'right' | 'left' | 'overlay'>('right')
  const popover = useRef<HTMLDivElement | null>(null)
  const dock = useRef<HTMLDivElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const selection = state.selections.find(row => row.sessionId === String(sessionId))
  const active = selectedTeam(state.teams, state.selections, String(sessionId))
  // A stored role identity that no longer names a member of the selected Team
  // is a missing selection, never a silent fall back to the captain: the Host
  // refuses that Session's tools, so the control must say so.
  const roleId = selectedRoleId(selection)
  const activeMember = selectedMember(state.teams, state.selections, String(sessionId))
  const missingTeam = selection !== undefined && active === undefined
  const missingMember = active !== undefined && roleId !== undefined && activeMember === undefined
  const missing = missingTeam || missingMember
  const missingLabel = missingTeam
    ? t('composerMissing').replace('{team}', selection?.teamId ?? '')
    : missingMember
      ? t('composerMissingMember')
        .replace('{team}', active.name.trim() === '' ? active.id : active.name)
        .replace('{member}', roleId ?? '')
      : ''
  // A member carries its own accent; the captain's Team color is the fallback
  // for a member that configures none, so the trigger never loses its dot.
  const accent = active === undefined ? '' : activeMember === undefined ? active.captain.color : activeMember.color
  const triggerLabel = missing
    ? missingLabel
    : active === undefined
      ? t('composerNone')
      : activeMember === undefined
        ? (active.name === '' ? active.id : active.name)
        : `${active.name === '' ? active.id : active.name} · ${activeMember.name.trim() === '' ? (activeMember.id ?? '') : activeMember.name}`
  // A selection the Host refused is reported here, on the control the user
  // clicked: the trigger's own title carries it and a sibling notice makes it
  // visible without a hover, because the failure this replaces was exactly a
  // click that left no trace anywhere. A document this page cannot use says so
  // in the title too, so a disabled trigger is never a dead end.
  const failure = state.selectionFailure === undefined ? undefined : selectionFailureText(state.selectionFailure, t)
  const issue = state.formIssue === undefined ? undefined : t(FORM_ISSUE_KEYS[state.formIssue])
  const writable = state.status === 'ready' && state.writable
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<'all' | 'builtin' | 'custom'>('all')
  const [series, setSeries] = useState<TeamSeries | 'all'>('all')
  const [categoryId, setCategoryId] = useState('')

  /**
   * Team Skills bound to each role of the Team whose panel is open, keyed by the
   * role a selection addresses: the captain slot under {@link CAPTAIN_ROLE}, and
   * every member under its own id.
   *
   * Only the roles' own bindings count: a captain's skills are not a member's,
   * and a skill the library does not list has nothing to show. The captain is
   * read alongside the members because a shipped captain carries workflow skills
   * of its own, and the row that starts a captain conversation has to say so.
   */
  const skillNamesByRole = useMemo(() => {
    const byRole = new Map<string, string[]>()
    const assets = skillsState.library?.assets ?? []
    if (hoverTeamId === undefined) return byRole
    for (const asset of assets) {
      for (const binding of asset.bindings) {
        if (binding.teamId !== hoverTeamId) continue
        const bindingRoleId = binding.captain ? CAPTAIN_ROLE : binding.roleId
        const names = byRole.get(bindingRoleId) ?? []
        if (!names.includes(asset.skillId)) names.push(asset.skillId)
        byRole.set(bindingRoleId, names)
      }
    }
    return byRole
  }, [skillsState.library, hoverTeamId])

  // The captain row opens a captain conversation, so it states the captain's own
  // bindings exactly the way a member row states that member's.
  const captainSkillIds = hoverTeamId === undefined ? [] : skillNamesByRole.get(CAPTAIN_ROLE) ?? []

  /** Cancel a pending panel close, so a hover that continues keeps the panel up. */
  const cancelHoverClose = (): void => {
    if (hoverTimer.current === undefined) return
    clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
  }

  /** Show the panel of one Team and cancel any close the previous row scheduled. */
  const showPanel = (teamId: string): void => {
    cancelHoverClose()
    setHoverTeamId(teamId)
  }

  /** Schedule the panel close that a pointer or focus leaving a row starts. */
  const schedulePanelClose = (): void => {
    cancelHoverClose()
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined
      setHoverTeamId(undefined)
    }, PANEL_GRACE_MS)
  }

  /** Close the picker and forget the panel it was showing. */
  const closePicker = (): void => {
    cancelHoverClose()
    setHoverTeamId(undefined)
    setPanelPlacement('right')
    setOpen(false)
  }

  // A closed picker must never reopen on the Team the last visit happened to
  // leave hovered, and its timer must not outlive the panel it would close.
  useEffect(() => {
    if (open) return
    cancelHoverClose()
    setHoverTeamId(undefined)
    setPanelPlacement('right')
  }, [open])

  // Close on Escape or on a press outside, which is what a popover that is not a
  // native menu has to do itself.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') closePicker() }
    const onDown = (event: MouseEvent): void => {
      const node = popover.current
      if (node !== null && event.target instanceof Node && !node.contains(event.target)) closePicker()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  useEffect(() => () => { cancelHoverClose() }, [])

  const hoverTeam = hoverTeamId === undefined ? undefined : state.teams.find(team => team.id === hoverTeamId)

  // Keep the panel beside the picker whenever it fits there, flip it to the
  // left when only that side has room, and fall back to the overlay above the
  // picker when neither side does — a panel that opens half off-screen cannot
  // be clicked, and CSS alone cannot know the width the picker actually took.
  useLayoutEffect(() => {
    if (!open || hoverTeam === undefined) {
      setPanelPlacement('right')
      return
    }
    const measure = (): void => {
      const dockNode = dock.current
      const panelNode = panel.current
      if (dockNode === null || panelNode === null) return
      const dockRect = dockNode.getBoundingClientRect()
      const width = panelNode.getBoundingClientRect().width
      const overflowsRight = dockRect.right + PANEL_GAP_PX + width > window.innerWidth - PANEL_VIEWPORT_MARGIN_PX
      if (!overflowsRight) {
        setPanelPlacement('right')
        return
      }
      // A flipped panel must stay inside the element that clips the composer:
      // reaching the viewport edge is not enough when the composer itself ends
      // further in, and a panel under that edge would be cut in half.
      const clipRect = dockNode.offsetParent instanceof HTMLElement ? dockNode.offsetParent.getBoundingClientRect() : undefined
      const leftEdge = dockRect.left - PANEL_GAP_PX - width
      const leftLimit = Math.max(clipRect?.left ?? 0, PANEL_VIEWPORT_MARGIN_PX) + PANEL_VIEWPORT_MARGIN_PX
      setPanelPlacement(leftEdge >= leftLimit ? 'left' : 'overlay')
    }
    measure()
    window.addEventListener('resize', measure)
    return () => { window.removeEventListener('resize', measure) }
  }, [open, hoverTeam])

  const tokens = queryTokens(query)
  const categories = useMemo(() => orderedCategories(state.categories), [state.categories])
  // The same taxonomy as the settings list: source, then the series or the
  // reader's own categories, with placement winning over the shipped series.
  const groups = useMemo(() => groupTeams(
    state.teams.filter((team: TeamPreset) => {
      const matchesSource = source === 'all' || teamOrigin(team.id).source === source
      const matchesCategory = matchesCategoryFilter(team, series, categoryId, state.teamCategories)
      const matchesQuery = tokens.length === 0 || matchTeam(team, tokens) !== undefined
      return matchesSource && matchesCategory && matchesQuery
    }),
    state.categories,
    state.teamCategories,
  ), [state.teams, state.categories, state.teamCategories, source, series, categoryId, tokens])
  const groupLabel = (group: (typeof groups)[number]): string => {
    if (group.kind === 'series') return group.series === 'classic-development' ? t('composeSeriesDev') : t('composeSeriesModes')
    if (group.kind === 'category') {
      return categories.find(entry => entry.id === group.categoryId)?.name ?? group.categoryId ?? ''
    }
    return t('composeUncategorized')
  }

  // The mode this control is drawn under travels with the click: the Host's own
  // edge for a selection change cannot record a preference (it runs inside the
  // Loader's transaction), so the write that carries the selection carries the
  // switch too. `undefined` means this build cannot observe the mode, and then
  // nothing is remembered rather than a value guessed from a missing one.
  const teamModeEnabled = teamMode?.enabled
  const choose = (teamId: string | undefined): void => {
    closePicker()
    void props.selectTeam(String(sessionId), teamId, teamModeEnabled)
  }

  const chooseMember = (teamId: string, memberId: string): void => {
    closePicker()
    void props.selectMember(String(sessionId), teamId, memberId, teamModeEnabled)
  }

  /** Whether the panel row is the selection this Session currently talks to. */
  const isActiveCaptain = (team: TeamPreset): boolean => selection?.teamId === team.id && roleId === undefined
  const isActiveMember = (team: TeamPreset, member: TeamAgentPreset): boolean =>
    selection?.teamId === team.id && roleId !== undefined && member.id === roleId

  /** Keep the panel up while focus moves between the picker and the panel. */
  const onDockBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) {
      // The row's own blur scheduled a close before this bubbled here; focus
      // moving into the panel is exactly the case that close must be cancelled.
      cancelHoverClose()
      return
    }
    schedulePanelClose()
  }

  if (teamMode !== undefined && teamMode.enabled !== true) return null
  return (
    <>
      <span className={css.wrap} ref={popover}>
        <button
          type="button"
          className={activeMember === undefined ? css.trigger : `${css.trigger} ${css.triggerMember}`}
          disabled={!writable}
          aria-haspopup="listbox"
          aria-expanded={open}
          title={failure ?? issue ?? (missing ? `${missingLabel}. ${t('composerMissingHint')}` : t('composerHint'))}
          onClick={() => { setOpen(value => !value) }}
        >
          {accent === ''
            ? null
            : (
              <span
                className={css.accentDot}
                style={{ background: accent }}
                aria-hidden
              />
            )}
          <span className={css.triggerLabel} aria-label={t('composerTitle')}>
            {triggerLabel}
          </span>
          <span className={css.triggerIcon}><IconChevronDownOutlineRegular size={14} /></span>
        </button>

        {open ? (
          <div className={css.dock} ref={dock} onBlur={onDockBlur}>
            <div className={css.popover} role="listbox" aria-label={t('composeTitle')}>
              <div className={css.popHead}>
                <span>{t('composeTitle')}</span>
                <button type="button" className={css.popClose} onClick={() => { closePicker() }}>{t('composeClose')}</button>
              </div>
              <input
                className={css.popSearch}
                autoFocus
                value={query}
                placeholder={t('composeSearch')}
                onChange={(event) => { setQuery(event.target.value) }}
              />
              {/* Two cascading selects: the category list is the source's own
                  taxonomy, so switching the source can never leave a category
                  selected that the new source does not offer. */}
              <div className={css.popFilters}>
                <label className={css.popFilterRow}>
                  <span className={css.popFilterLabel}>{t('filterSource')}</span>
                  <select
                    className={css.popSelect}
                    value={source}
                    onChange={(event) => {
                      const next = event.target.value
                      setSource(next === 'builtin' || next === 'custom' ? next : 'all')
                      setSeries('all')
                      setCategoryId('')
                    }}
                  >
                    <option value="all">{t('listAll')}</option>
                    <option value="builtin">{t('listBuiltin')}</option>
                    <option value="custom">{t('listCustom')}</option>
                  </select>
                </label>
                <label className={css.popFilterRow}>
                  <span className={css.popFilterLabel}>{t('filterCategory')}</span>
                  <select
                    className={css.popSelect}
                    value={series !== 'all' ? `series:${series}` : categoryId === '' ? '' : `category:${categoryId}`}
                    onChange={(event) => {
                      const next = event.target.value
                      if (next.startsWith('series:')) {
                        const id = next.slice('series:'.length)
                        const known = TEAM_SERIES.find(entry => entry.id === id)
                        setSeries(known === undefined ? 'all' : known.id)
                        setCategoryId('')
                        return
                      }
                      setSeries('all')
                      setCategoryId(next.startsWith('category:') ? next.slice('category:'.length) : '')
                    }}
                  >
                    <option value="">{t('listAll')}</option>
                    {source === 'custom' ? null : TEAM_SERIES.map(entry => (
                      <option key={entry.id} value={`series:${entry.id}`}>
                        {entry.id === 'classic-development' ? t('seriesDevelopment') : t('seriesWorkModes')}
                      </option>
                    ))}
                    {source === 'builtin' ? null : categories.map(entry => (
                      <option key={entry.id} value={`category:${entry.id}`}>{entry.name}</option>
                    ))}
                    {source === 'custom' && categories.length === 0
                      ? <option value="" disabled>{t('filterNoCategory')}</option>
                      : null}
                  </select>
                </label>
              </div>
              <div className={css.popList}>
                {/* The no-Team choice is pinned first, exactly as the prototype
                    specifies: leaving the Session without a Team must never depend
                    on scrolling past the Catalogue. */}
                <button
                  type="button"
                  className={`${css.popOption} ${selection === undefined ? css.popOptionActive : ''}`}
                  onClick={() => { choose(undefined) }}
                >
                  <span className={css.popOptionName}>{t('composerNone')}</span>
                  <span className={css.popOptionSub}>{t('composeNoneSub')}</span>
                </button>
                {missing ? (
                  <button type="button" className={css.popOption} disabled>
                    <span className={css.popOptionName}>{missingLabel}</span>
                    <span className={css.popOptionSub}>{t('composerMissingHint')}</span>
                  </button>
                ) : null}
                {groups.map(group => group.teams.length === 0 ? null : (
                  <div key={group.id}>
                    <div className={css.popGroup}>{groupLabel(group)}</div>
                    {group.teams.map((team: TeamPreset) => (
                      <button
                        key={team.id}
                        type="button"
                        role="option"
                        aria-selected={selection?.teamId === team.id}
                        className={`${css.popOption} ${selection?.teamId === team.id ? css.popOptionActive : ''}`}
                        onClick={() => { choose(team.id) }}
                        onMouseEnter={() => { showPanel(team.id) }}
                        onMouseLeave={schedulePanelClose}
                        onFocus={() => { showPanel(team.id) }}
                        onBlur={schedulePanelClose}
                      >
                        <span className={css.popOptionName}>{team.name === '' ? team.id : team.name}</span>
                        <span className={css.popOptionSub} title={team.description}>{team.description || team.metadata?.summary || ''}</span>
                      </button>
                    ))}
                  </div>
                ))}
                {groups.every(group => group.teams.length === 0) ? <div className={css.popEmpty}>{t('composeEmpty')}</div> : null}
              </div>
            </div>

            {hoverTeam === undefined ? null : (
              <div
                ref={panel}
                className={`${css.memberPanel} ${panelPlacement === 'left' ? css.memberPanelLeft : panelPlacement === 'overlay' ? css.memberPanelOverlay : ''}`}
                role="group"
                aria-label={t('composePanelTitle')}
                onMouseEnter={cancelHoverClose}
                onMouseLeave={schedulePanelClose}
              >
                <div className={css.panelHead}>
                  <span className={css.panelTitle}>{t('composePanelTitle')}</span>
                  <span className={css.panelTeam}>{hoverTeam.name === '' ? hoverTeam.id : hoverTeam.name}</span>
                </div>
                <div className={css.panelSection}>{t('composePanelCaptain')}</div>
                <button
                  type="button"
                  className={`${css.panelRow} ${isActiveCaptain(hoverTeam) ? css.panelRowActive : ''}`}
                  aria-pressed={isActiveCaptain(hoverTeam)}
                  title={t('composePanelCaptainHint')}
                  onClick={() => { choose(hoverTeam.id) }}
                >
                  <span className={css.panelRowHead}>
                    <span
                      className={css.panelDot}
                      style={hoverTeam.captain.color === '' ? undefined : { background: hoverTeam.captain.color }}
                      aria-hidden
                    />
                    <span className={css.panelName}>{hoverTeam.captain.name.trim() === '' ? t('composePanelCaptain') : hoverTeam.captain.name}</span>
                    <span className={css.panelBadge}>{t('composePanelCaptain')}</span>
                  </span>
                  <span className={css.panelRoute}>{t('composePanelSessionModel')}</span>
                  {hoverTeam.captain.description.trim() === '' ? null : <span className={css.panelDesc}>{hoverTeam.captain.description}</span>}
                  {captainSkillIds.length === 0 ? null : (
                    <span className={css.panelSkillTags}>
                      {captainSkillIds.map(name => (
                        <span key={name} className={css.panelSkillTag} style={skillTagStyle(name)} title={name}>{skillLabel(name, t)}</span>
                      ))}
                    </span>
                  )}
                </button>
                <div className={css.panelSection}>{t('composePanelMembers')}</div>
                {hoverTeam.members.length === 0
                  ? <div className={css.panelEmpty}>{t('composePanelEmptyMembers')}</div>
                  : hoverTeam.members.map((member: TeamAgentPreset, index: number) => {
                    // A member without a stable identity cannot be named by a
                    // selection, so it is shown disabled with the reason rather
                    // than offered as a click that would write nothing usable.
                    const selectable = member.id !== undefined && member.id.trim() !== ''
                    const route = memberRouteLabel(state.providers, member) ?? t('composePanelSessionModel')
                    // Only this member's own role bindings: a captain's skills and
                    // another role's skills are not what this conversation loads.
                    const boundNames = member.id === undefined ? [] : skillNamesByRole.get(member.id) ?? []
                    return (
                      <button
                        key={member.id ?? `${hoverTeam.id}:${index}`}
                        type="button"
                        className={`${css.panelRow} ${isActiveMember(hoverTeam, member) ? css.panelRowActive : ''}`}
                        aria-pressed={isActiveMember(hoverTeam, member)}
                        disabled={!selectable}
                        title={selectable ? t('composePanelSoloHint') : t('composePanelNoId')}
                        onClick={() => {
                          if (member.id === undefined || member.id.trim() === '') return
                          chooseMember(hoverTeam.id, member.id)
                        }}
                      >
                        <span className={css.panelRowHead}>
                          <span
                            className={css.panelDot}
                            style={member.color === '' ? undefined : { background: member.color }}
                            aria-hidden
                          />
                          <span className={css.panelName}>{member.name.trim() === '' ? (member.id ?? t('composePanelMembers')) : member.name}</span>
                        </span>
                        <span className={css.panelRoute}>{route}</span>
                        {member.description.trim() === '' ? null : <span className={css.panelDesc}>{member.description}</span>}
                        {boundNames.length === 0 ? null : (
                          <span className={css.panelSkillTags}>
                            {boundNames.map(name => (
                              <span key={name} className={css.panelSkillTag} style={skillTagStyle(name)} title={name}>{skillLabel(name, t)}</span>
                            ))}
                          </span>
                        )}
                        {selectable ? null : <span className={css.panelDesc}>{t('composePanelNoId')}</span>}
                      </button>
                    )
                  })}
                <div className={css.panelHint}>
                  {hoverTeam.members.length === 0 ? t('composePanelCaptainHint') : t('composePanelSoloHint')}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </span>
      {failure === undefined ? null : <span className={css.failure} role="status">{failure}</span>}
    </>
  )
}
