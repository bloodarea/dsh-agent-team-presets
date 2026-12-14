// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { AdvisoryModePane, AdvisoryModeToggle, ADVISORY_PANE_KEY } from '../src/client/AdvisoryModeToggle.tsx'
import type { AdvisoryModeToggleProps } from '../src/client/AdvisoryModeToggle.tsx'
import { zh } from '../src/client/locales.ts'
import type { TeamPresetsState } from '../src/client/team-presets-controller.ts'

/** A ready, writable document; each case overrides only what it exercises. */
function state(overrides: Partial<TeamPresetsState> = {}): TeamPresetsState {
  return {
    status: 'ready', writable: true, saving: false, failed: false, teams: [], selections: [],
    categories: [], teamCategories: [], execution: 'loading', catalogue: 'ready', providers: [],
    cataloguePartial: false, tools: [], toolCatalogue: 'idle', dirty: false, defaults: undefined,
    externalUpdate: undefined, formIssue: undefined, selectionFailure: undefined, executions: [],
    categorySaving: false, categoryFailure: undefined, selectionPending: undefined,
    watchdogEnabled: true, watchdogWrite: 'idle',
    advisorySessions: [], advisoryWrite: 'idle', advisoryPending: undefined,
    advisors: {}, advisorsSupported: true, advisorWrite: 'idle', advisorPending: undefined,
    ...overrides,
  } as TeamPresetsState
}

const cleanups: (() => void)[] = []
afterEach(() => { cleanups.splice(0).forEach(cleanup => { cleanup() }); vi.unstubAllGlobals() })

/** Mount the actual session gate with controllable Host readback. */
function mount(initial = state(), overrides: Partial<AdvisoryModeToggleProps> = {}) {
  let current = initial
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const props = {
    t: (key: keyof typeof zh, params?: Record<string, string>) => {
      const text = zh[key]
      return params === undefined ? text : Object.entries(params).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, value), text)
    },
    sessionId: 'session-1', locked: false,
    dismiss: vi.fn(), reportFailure: vi.fn(),
    // The menu supplies these; a root Session with no subagent origin is the
    // default, and `overrides` narrows it per case.
    useSession: (select: (snapshot: { subagent: unknown }) => unknown) => select({ subagent: null }),
    useSessions: (select: (state: { byId: Record<string, { origin?: string }> }) => unknown) =>
      select({ byId: { 'session-1': {} } }),
    openPane: vi.fn(),
    requestAdvisoryEnabled: vi.fn(async (_enabled: boolean) => null),
    useTeamPresets: (select: (snapshot: TeamPresetsState) => unknown) => select(current),
    ...overrides,
  } as unknown as AdvisoryModeToggleProps
  /** Render the pane, where the switch lives, unless a case asks for the row. */
  let surface: 'pane' | 'row' = 'pane'
  const render = (next: TeamPresetsState): void => {
    current = next
    const Component = surface === 'pane' ? AdvisoryModePane : AdvisoryModeToggle
    act(() => { root.render(<Component {...props} />) })
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  render(initial)
  cleanups.push(() => { act(() => { root.unmount() }); host.remove() })
  return { host, render, props }
}

it('preserves the Host-confirmed current-session gate and keeps the pane open across a write', async () => {
  const { host, render, props } = mount()
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.getAttribute('aria-label')).toBe(zh.advisoryEnableLabel)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  // The pane ends at the description: the official Agent-teamwork pane has no
  // trailing affordance, and a second glyph after the sentence read as a
  // leftover rather than as help.
  expect(host.querySelector('svg')).toBeNull()
  await act(async () => { toggle.click(); await Promise.resolve() })
  expect(props.requestAdvisoryEnabled).toHaveBeenCalledExactlyOnceWith(true)
  // The switch must not dismiss the menu. Dismissing closed the pane before the
  // write settled, so the only feedback a click produced was the whole menu
  // vanishing — which reads as "the switch does nothing".
  expect(props.dismiss).not.toHaveBeenCalled()
  expect(toggle.isConnected).toBe(true)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  render(state({ advisorySessions: ['session-2'] }))
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  render(state({ advisorySessions: ['session-1'] }))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await act(async () => { toggle.click(); await Promise.resolve() })
  expect(props.requestAdvisoryEnabled).toHaveBeenLastCalledWith(false)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})

it('offers only the session switch and information affordance, never FieldPickers or route controls', () => {
  const { host } = mount()
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1)
  // One button: the switch itself. The information affordance is inline text
  // with a tooltip, not a second control competing for the row's hit target.
  expect(host.querySelectorAll('button')).toHaveLength(1)
  expect(host.querySelector('input, select, textarea, [aria-haspopup="listbox"], [role="listbox"], [role="menuitem"], [role="group"]')).toBeNull()
  for (const label of [zh.provider, zh.model, zh.effort]) {
    expect([...host.querySelectorAll('label, span')].some(node => node.textContent === label)).toBe(false)
    expect(host.querySelector(`[aria-label="${label}"]`)).toBeNull()
  }
})

it('renders the summary row as a menu item that opens its pane and never toggles the gate', () => {
  const { host, props } = mount()
  // Re-render as the root-menu row rather than the pane.
  const rowHost = document.createElement('div')
  document.body.append(rowHost)
  const rowRoot = createRoot(rowHost)
  act(() => { rowRoot.render(<AdvisoryModeToggle {...props} />) })
  const row = rowHost.querySelector<HTMLButtonElement>('[role="menuitem"]')!
  expect(row).not.toBeNull()
  expect(row.getAttribute('data-model-menu-pane')).toBe(ADVISORY_PANE_KEY)
  expect(row.querySelector(`[class*="state"]`)!.textContent).toBe(zh.advisoryOff)
  act(() => { row.click() })
  // The row navigates; it is not a switch, so it must not write the gate.
  expect(props.openPane).toHaveBeenCalledExactlyOnceWith({ key: ADVISORY_PANE_KEY, title: zh.advisoryEnableLabel })
  expect(props.requestAdvisoryEnabled).not.toHaveBeenCalled()
  expect(rowHost.querySelector('[role="switch"]')).toBeNull()
  act(() => { rowRoot.unmount() })
  rowHost.remove()
  expect(host.querySelector('[role="switch"]')).not.toBeNull()
})

it('keeps the summary row visible but disabled when the deployment closes advisors', () => {
  const { props } = mount(state({ advisorsSupported: false }))
  const rowHost = document.createElement('div')
  document.body.append(rowHost)
  const rowRoot = createRoot(rowHost)
  act(() => { rowRoot.render(<AdvisoryModeToggle {...props} />) })
  const row = rowHost.querySelector<HTMLButtonElement>('[role="menuitem"]')!
  // Dimmed, not hidden: a feature the reader has seen must not silently vanish.
  expect(row).not.toBeNull()
  expect(row.disabled).toBe(true)
  act(() => { rowRoot.unmount() })
  rowHost.remove()
})

it('keeps pending gate writes disabled, reports failures, and retains the Host value', async () => {
  let settle!: (value: string | null) => void
  const request = vi.fn(() => new Promise<string | null>(resolve => { settle = resolve }))
  const { host, props } = mount(state({ advisorySessions: ['session-1'] }), { requestAdvisoryEnabled: request })
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  act(() => { toggle.click() })
  expect(toggle.disabled).toBe(true)
  // The panel states nothing beyond the switch: saving and read-only are
  // conveyed by the disabled control, not by extra prose.
  expect(host.querySelector('[role="status"]')).toBeNull()
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  act(() => { toggle.click() })
  expect(request).toHaveBeenCalledExactlyOnceWith(false)
  await act(async () => { settle('refused by host'); await Promise.resolve() })
  expect(props.reportFailure).toHaveBeenCalledExactlyOnceWith('refused by host')
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('refused by host')
  expect(toggle.disabled).toBe(false)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})

it.each([
  { advisoryWrite: 'saving' as const },
  { advisoryPending: 'session-1' },
])('honors remote pending state %j and surfaces thrown gate failures', async (pending) => {
  const { host, props, render } = mount(state(pending), {
    requestAdvisoryEnabled: vi.fn(async () => { throw new Error('gate transport failure') }),
  })
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.disabled).toBe(true)
  // The panel states nothing beyond the switch: saving and read-only are
  // conveyed by the disabled control, not by extra prose.
  expect(host.querySelector('[role="status"]')).toBeNull()
  render(state())
  await act(async () => { toggle.click(); await Promise.resolve() })
  const failure = zh.advisoryFailed.replace('{message}', 'gate transport failure')
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(failure)
  expect(props.reportFailure).toHaveBeenCalledWith(failure)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
})

it.each([
  { writable: false }, { status: 'loading' as const }, { advisorsSupported: false }, { saving: true },
])('blocks gate writes for unavailable/read-only/saving state %j', (overrides) => {
  const { host, props } = mount(state(overrides))
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.disabled).toBe(true)
  act(() => { toggle.click() })
  expect(props.requestAdvisoryEnabled).not.toHaveBeenCalled()
  expect(props.dismiss).not.toHaveBeenCalled()
  expect(host.querySelector('[role="status"]')).toBeNull()
})

it('honors a locked menu', () => {
  const { host, props } = mount(state(), { locked: true })
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.disabled).toBe(true)
  expect(host.querySelector('[role="status"]')).toBeNull()
  act(() => { toggle.click() })
  expect(props.requestAdvisoryEnabled).not.toHaveBeenCalled()
})

it('stays operable whenever the host exposes advisors and the document is writable', async () => {
  // There is no deployment-wide advisor switch to mirror any more, so nothing in
  // the stored kind records can close this Session gate. The only inputs are the
  // host capability and the document's writability.
  const closed = state({
    advisors: { 'general-text': { provider: 'deepseek', model: 'deepseek-chat', thinkingEffort: '', enabled: false } },
    advisorySessions: ['session-1'],
  })
  const { host, props } = mount(closed)
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.disabled).toBe(false)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await act(async () => { toggle.click(); await Promise.resolve() })
  expect(props.requestAdvisoryEnabled).toHaveBeenCalledExactlyOnceWith(false)

  const open = mount(state({ advisors: {}, advisorySessions: [] }))
  const other = open.host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(other.disabled).toBe(false)
  await act(async () => { other.click(); await Promise.resolve() })
  expect(open.props.requestAdvisoryEnabled).toHaveBeenCalledExactlyOnceWith(true)
})
