// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { AdvisoryModeToggle } from '../src/client/AdvisoryModeToggle.tsx'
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
    requestAdvisoryEnabled: vi.fn(async (_enabled: boolean) => null),
    useTeamPresets: (select: (snapshot: TeamPresetsState) => unknown) => select(current),
    ...overrides,
  } as unknown as AdvisoryModeToggleProps
  const render = (next: TeamPresetsState): void => {
    current = next
    act(() => { root.render(<AdvisoryModeToggle {...props} />) })
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  render(initial)
  cleanups.push(() => { act(() => { root.unmount() }); host.remove() })
  return { host, render, props }
}

it('preserves the Host-confirmed current-session gate and dismisses only its switch action', async () => {
  const { host, render, props } = mount()
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.getAttribute('aria-label')).toBe(zh.advisoryLabel)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(host.querySelector('[aria-label="' + zh.advisoryInfoLabel + '"]')).not.toBeNull()
  await act(async () => { toggle.click(); await Promise.resolve() })
  expect(props.requestAdvisoryEnabled).toHaveBeenCalledExactlyOnceWith(true)
  expect(props.dismiss).toHaveBeenCalledTimes(1)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  render(state({ advisorySessions: ['session-2'] }))
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  render(state({ advisorySessions: ['session-1'] }))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await act(async () => { toggle.click(); await Promise.resolve() })
  expect(props.requestAdvisoryEnabled).toHaveBeenLastCalledWith(false)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})

it('offers only the session switch and information button, never FieldPickers or route controls', () => {
  const { host } = mount()
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1)
  expect(host.querySelectorAll('button')).toHaveLength(2)
  expect(host.querySelector('input, select, textarea, [aria-haspopup="listbox"], [role="listbox"], [role="menuitem"], [role="group"]')).toBeNull()
  for (const label of [zh.provider, zh.model, zh.effort]) {
    expect([...host.querySelectorAll('label, span')].some(node => node.textContent === label)).toBe(false)
    expect(host.querySelector(`[aria-label="${label}"]`)).toBeNull()
  }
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
