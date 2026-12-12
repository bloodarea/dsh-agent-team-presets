// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { TeamPresetsSection } from '../src/client/TeamPresetsSection.tsx'
import type { TeamPresetsSectionProps } from '../src/client/TeamPresetsSection.tsx'
import { zh } from '../src/client/locales.ts'
import type { TeamPresetsState } from '../src/client/team-presets-controller.ts'
import { ADVISOR_KINDS } from '../src/advisor/kinds.ts'

it('navigates to global settings and exposes the Watchdog control and save feedback', () => {
  let state = {
    status: 'ready', writable: true, teams: [], categories: [], teamCategories: [], execution: 'loading',
    watchdogEnabled: true, watchdogWrite: 'idle',
    advisors: {}, advisorsSupported: true, advisoryMode: 'tool',
    advisorWrite: 'idle', advisorPending: undefined,
    advisorySettingWrite: 'idle', advisorySettingPending: undefined,
    providers: [], catalogue: 'ready' as const, cataloguePartial: false,
  } satisfies Partial<TeamPresetsState> as TeamPresetsState
  const setWatchdogEnabled = vi.fn(async (_enabled: boolean) => {})
  const setAdvisorEntry = vi.fn(async () => true)
  const setAdvisoryMode = vi.fn(async () => {})
  const props = {
    t: key => zh[key],
    useTeamPresets: select => select(state),
    refreshCatalogue: () => {},
    setWatchdogEnabled,
    setAdvisorEntry,
    setAdvisoryMode,
  } satisfies Pick<TeamPresetsSectionProps, 't' | 'useTeamPresets' | 'refreshCatalogue' | 'setWatchdogEnabled' | 'setAdvisorEntry' | 'setAdvisoryMode'>
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)

  function expectPanel(tab: HTMLButtonElement) {
    const panel = host.querySelector('[role="tabpanel"]')!
    expect(panel.id).toBe(tab.getAttribute('aria-controls'))
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id)
    expect(host.querySelector('footer')).toBeNull()
    expect(host.querySelectorAll('[aria-selected="true"]')).toHaveLength(1)
    expect(tab.getAttribute('aria-selected')).toBe('true')
    return panel
  }

  const render = () => { act(() => { root.render(<TeamPresetsSection {...props as TeamPresetsSectionProps} />) }) }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    render()
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(tabs.map(tab => tab.textContent)).toEqual([zh.tabTeams, zh.tabAdvisors, zh.tabGlobal])
    const [teams, advisors, global] = tabs as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement]
    expect(host.querySelector('footer')).not.toBeNull()
    expect(tabs.map(tab => tab.tabIndex)).toEqual([0, -1, -1])

    act(() => { advisors.click() })
    // The Advisor tab is a real page now, not a placeholder: it names the tab it
    // belongs to and offers the controls the stored configuration is read from.
    const advisorPanel = expectPanel(advisors)
    expect(advisorPanel.textContent).toContain(zh.tabAdvisors)
    // Two kinds of section and no more: one card per plugin-owned kind (each
    // carrying that kind's own model route) plus the consultation mode. There is
    // no deployment-wide gate card any more.
    expect(advisorPanel.querySelectorAll('section')).toHaveLength(1 + ADVISOR_KINDS.length)
    const kindToggles = [...advisorPanel.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
    expect(kindToggles).toHaveLength(ADVISOR_KINDS.length)
    ADVISOR_KINDS.forEach((spec, index) => {
      expect(kindToggles[index]!.getAttribute('aria-label')).toBe(`${zh.advisorEnabled}: ${spec.label}`)
      act(() => { kindToggles[index]!.click() })
      expect(setAdvisorEntry).toHaveBeenLastCalledWith(spec.kind, { enabled: true })
    })
    const modes = [...advisorPanel.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')]
    expect(modes.map(mode => mode.value)).toEqual(['tool', 'proactive'])
    expect(modes.map(mode => mode.checked)).toEqual([true, false])
    act(() => { modes[1]!.click() })
    expect(setAdvisoryMode).toHaveBeenCalledExactlyOnceWith('proactive')
    // Each kind carries its own route on this page; what must NOT be here is any
    // of the retired member-management or runtime-budget controls.
    expect(advisorPanel.querySelector('[aria-haspopup="listbox"]')).not.toBeNull()
    expect(advisorPanel.textContent).not.toContain(zh.advisorAdd)
    expect(advisorPanel.querySelector('input[type="number"]')).toBeNull()

    act(() => { advisors.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    const panel = expectPanel(global)
    expect(document.activeElement).toBe(global)
    expect(tabs.map(tab => tab.tabIndex)).toEqual([-1, -1, 0])

    const toggle = panel.querySelector<HTMLButtonElement>('button[role="switch"]')!
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    const label = toggle.labels?.[0]!
    expect(label.textContent).toBe(zh.watchdogLabel)
    expect(panel.textContent).toContain(zh.watchdogDescription)
    act(() => { toggle.focus(); label.click() })
    expect(setWatchdogEnabled).toHaveBeenCalledExactlyOnceWith(false)

    state = { ...state, watchdogWrite: 'saving' }
    render()
    expect(document.activeElement).toBe(toggle)
    expect(toggle.getAttribute('aria-disabled')).toBe('true')
    expect(panel.querySelector('[role="status"]')?.textContent).toBe(zh.saving)
    act(() => { toggle.click() })
    expect(setWatchdogEnabled).toHaveBeenCalledTimes(1)

    state = { ...state, watchdogWrite: 'failed' }
    render()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(panel.querySelector('[role="status"]')?.textContent).toBe(zh.watchdogSaveFailed)

    state = { ...state, watchdogEnabled: false, watchdogWrite: 'saved' }
    render()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(panel.querySelector('[role="status"]')?.textContent).toBe(zh.watchdogSaved)

    state = { ...state, writable: false }
    render()
    expect(toggle.disabled).toBe(true)
    expect(panel.getAttribute('tabindex')).toBe('0')
    expect(document.getElementById(panel.getAttribute('aria-describedby')!)?.textContent).toBe(zh.readOnly)

    state = { ...state, watchdogEnabled: undefined, writable: true }
    render()
    expect(panel.querySelector('[role="switch"]')).toBeNull()
    expect(document.getElementById(panel.getAttribute('aria-describedby')!)?.textContent).toBe(zh.watchdogUnavailable)

    act(() => { global.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
    expect(document.activeElement).toBe(teams)
    expect(teams.getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('footer')).not.toBeNull()
  } finally {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('offers the reuse-last-choice switch and says what the next Session starts on', () => {
  let state = {
    status: 'ready', writable: true, teams: [], categories: [], teamCategories: [], execution: 'loading',
    watchdogEnabled: true, watchdogWrite: 'idle',
    reuseLastSelection: true, reuseLastWrite: 'idle',
    lastTeamUse: { enabled: true, teamId: 'team-1', roleId: '' },
    advisors: {}, advisorsSupported: true, advisoryMode: 'tool',
    advisorWrite: 'idle', advisorPending: undefined,
    advisorySettingWrite: 'idle', advisorySettingPending: undefined,
    providers: [], catalogue: 'ready' as const, cataloguePartial: false,
  } satisfies Partial<TeamPresetsState> as TeamPresetsState
  const setReuseLastSelection = vi.fn(async (_enabled: boolean) => {})
  // Interpolates the same way the real locale reader does, so the summary line
  // is compared as the user reads it.
  const read = (key: keyof typeof zh, parameters?: Record<string, unknown>) =>
    Object.entries(parameters ?? {}).reduce(
      (text, [name, value]) => text.replace(`{${name}}`, String(value)),
      zh[key],
    )
  const props = {
    t: read as unknown as TeamPresetsSectionProps['t'],
    useTeamPresets: select => select(state),
    refreshCatalogue: () => {},
    setWatchdogEnabled: vi.fn(async (_enabled: boolean) => {}),
    setReuseLastSelection,
    setAdvisorEntry: vi.fn(async () => true),
    setAdvisoryMode: vi.fn(async () => {}),
  } satisfies Pick<
    TeamPresetsSectionProps,
    't' | 'useTeamPresets' | 'refreshCatalogue' | 'setWatchdogEnabled' | 'setReuseLastSelection' | 'setAdvisorEntry' | 'setAdvisoryMode'
  >
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = () => { act(() => { root.render(<TeamPresetsSection {...props as TeamPresetsSectionProps} />) }) }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    render()
    act(() => { (host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]!).click() })
    const panel = host.querySelector('[role="tabpanel"]')!
    // The card is a real control: a labelled switch the user can flip.
    const toggle = [...panel.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
      .find(candidate => candidate.labels?.[0]?.textContent === zh.reuseLabel)!
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(panel.textContent).toContain(zh.reuseDescription)
    // The line names the Team the next brand-new Session will start on, so the
    // setting is not a promise the user has to take on faith.
    expect(panel.textContent).toContain(zh.reuseNext.replace('{value}', 'team-1'))
    act(() => { toggle.click() })
    expect(setReuseLastSelection).toHaveBeenCalledExactlyOnceWith(false)

    // A remembered "off" reads as such instead of naming a Team.
    state = { ...state, lastTeamUse: { enabled: false, teamId: 'team-1', roleId: '' } }
    render()
    const offPanel = host.querySelector('[role="tabpanel"]')!
    expect(offPanel.textContent).toContain(zh.reuseNextOff)

    // A failed write is reported on the control the user clicked.
    state = { ...state, reuseLastWrite: 'failed' }
    render()
    expect(host.querySelector('[role="tabpanel"]')!.textContent).toContain(zh.reuseSaveFailed)

    // A Host that does not serve the field offers no switch at all.
    state = { ...state, reuseLastSelection: undefined, reuseLastWrite: 'idle' }
    render()
    const barePanel = host.querySelector('[role="tabpanel"]')!
    expect([...barePanel.querySelectorAll('[role="switch"]')]
      .some(candidate => candidate.labels?.[0]?.textContent === zh.reuseLabel)).toBe(false)
    expect(barePanel.textContent).toContain(zh.reuseUnavailable)
  } finally {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  }
})
