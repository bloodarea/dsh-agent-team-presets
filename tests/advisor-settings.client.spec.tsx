// @vitest-environment jsdom
/** Fixed-kind advisor settings and their independent controller write lanes. */
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { ADVISOR_KINDS } from '../src/advisor/kinds.ts'
import { TeamPresetsController } from '../src/client/team-presets-controller.ts'
import { AdvisorSettingsView } from '../src/client/AdvisorSettingsView.tsx'
import type { AdvisorSettingsViewProps } from '../src/client/AdvisorSettingsView.tsx'
import { en, zh } from '../src/client/locales.ts'
import type { AdvisorEntry, TeamPresetsSection } from '../src/types.ts'

const FIRST_KIND = ADVISOR_KINDS[0]!.kind
function entry(overrides: Partial<AdvisorEntry> = {}): AdvisorEntry {
  return { provider: 'deepseek', model: 'deepseek-chat', thinkingEffort: 'high', enabled: true, ...overrides }
}
function section(overrides: Partial<TeamPresetsSection> = {}): TeamPresetsSection {
  return { teams: [], selections: [], advisors: { [FIRST_KIND]: entry() }, advisoryMode: 'tool', ...overrides }
}

/** A revision-fenced document lane with both root and per-kind path support. */
function controllerFor(options: {
  value?: TeamPresetsSection
  writable?: boolean
  refusals?: number
  formLanded?: boolean
} = {}) {
  const state = { value: options.value ?? section(), revision: 4, refusals: options.refusals ?? 0 }
  const calls: { ops: readonly SettingsPathOpView[]; revision: number | undefined }[] = []
  const formWrites: { field: string; value: unknown }[] = []
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of [...listeners]) listener() }
  const view = (): SettingsNamespaceView => ({
    ns: 'agent-team-presets', schema: {}, value: state.value as never,
    applies: 'live', secrets: [], revision: state.revision,
  })
  const applyOps = (ops: readonly SettingsPathOpView[]) => {
    for (const op of ops) {
      if (op.op !== 'set' || typeof op.path[0] !== 'string') continue
      const [field, kind] = op.path
      if (op.path.length === 1) state.value = { ...state.value, [field]: op.value } as TeamPresetsSection
      else if (field === 'advisors' && typeof kind === 'string') {
        state.value = { ...state.value, advisors: { ...state.value.advisors, [kind]: op.value as AdvisorEntry } }
      }
    }
    state.revision += 1
    notify()
  }
  const snapshot = (): ConfigFormSnapshot<TeamPresetsSection> => ({
    status: 'ready', value: state.value, base: undefined, user: undefined,
    revision: state.revision, writable: options.writable ?? true, mode: 'host',
  })
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const form: ConfigForm<TeamPresetsSection> = {
    getSnapshot: snapshot, subscribe,
    mutate: async (ops, revision) => {
      if (revision !== state.revision || options.formLanded === false) return false
      applyOps(ops)
      return true
    },
    set: async (field, value) => {
      formWrites.push({ field, value })
      if (options.formLanded === false) return false
      state.value = { ...state.value, [field]: value } as TeamPresetsSection
      state.revision += 1
      notify()
      return true
    },
    unset: async () => true,
  }
  const ctx = new Context()
  Object.defineProperty(ctx, 'configForms', { value: {
    get: () => form,
    describe: () => ({
      getSnapshot: () => ({ status: 'ready' as const, view: { namespaces: [view()], writable: options.writable ?? true, hasDocument: true } }),
      subscribe, ensure: () => Promise.resolve(), acceptView: notify,
    }),
  } })
  Object.defineProperty(ctx, 'remote', { value: {
    session: { modelCatalog: async () => ({ ok: true, value: { routableProviders: [], failures: [], groups: [] } }) },
    settings: {
      describe: async () => ({ ok: true, value: { namespaces: [view()], writable: options.writable ?? true, hasDocument: true } }),
      mutate: async (_ns: string, ops: readonly SettingsPathOpView[], revision: number | undefined) => {
        calls.push({ ops, revision })
        if (state.refusals > 0) {
          state.refusals -= 1
          state.revision += 1
          return { ok: false, error: { code: 'settings/conflict', message: 'conflict' } }
        }
        applyOps(ops)
        return { ok: true, value: view() }
      },
    },
    teamPresets: {
      catalog: async () => ({ ok: true, value: { tools: [] } }),
      execution: (signal: AbortSignal) => (async function* () {
        yield { teams: [] }
        if (!signal.aborted) await new Promise<void>(resolve => {
          signal.addEventListener('abort', () => { resolve() }, { once: true })
        })
      })(),
    },
  } })
  return { controller: new TeamPresetsController(ctx), state, calls, formWrites }
}

describe('fixed-kind controller settings', () => {
  it('reads the kind record and the tool mode; old documents remain unsupported', () => {
    const { controller } = controllerFor()
    // There is no deployment-wide switch in the projected state: each kind
    // carries its own enablement and that is the whole advisor switch.
    expect(controller.store.getSnapshot()).toMatchObject({
      advisors: { [FIRST_KIND]: entry() }, advisorsSupported: true, advisoryMode: 'tool',
    })
    expect('advisorEnabled' in controller.store.getSnapshot()).toBe(false)
    controller.dispose()
    const legacy = controllerFor({ value: { teams: [], selections: [] } })
    expect(legacy.controller.store.getSnapshot()).toMatchObject({
      advisors: {}, advisorsSupported: false, advisoryMode: 'tool',
    })
    legacy.controller.dispose()
  })

  it('reads the retired member-array advisors field as supported, not as an unreadable document', () => {
    // A profile written by the member-list release stores `advisors: []`. The
    // Host schema transforms that to an empty record, so the page must agree:
    // treating it as unreadable disabled every control and refused each write
    // with "could not confirm the change", while the document was perfectly
    // writable.
    const legacy = controllerFor({ value: { teams: [], selections: [], advisors: [] } })
    expect(legacy.controller.store.getSnapshot()).toMatchObject({
      advisors: {}, advisorsSupported: true, advisoryMode: 'tool',
    })
    legacy.controller.dispose()
  })

  it('writes either mode through the shared form', async () => {
    const { controller, formWrites, calls } = controllerFor()
    try {
      await controller.setAdvisoryMode('proactive')
      await controller.setAdvisoryMode('tool')
      expect(formWrites).toEqual([
        { field: 'advisoryMode', value: 'proactive' },
        { field: 'advisoryMode', value: 'tool' },
      ])
      expect(calls).toEqual([])
      expect(controller.store.getSnapshot()).toMatchObject({ advisoryMode: 'tool', advisorySettingWrite: 'saved' })
    } finally { controller.dispose() }
  })

  it.each(ADVISOR_KINDS.map(spec => [spec.kind]))('patches %s enabled without discarding its route or another entry', async (kind) => {
    const other = entry({ model: 'future-model' })
    const { controller, calls } = controllerFor({ value: section({ advisors: { [kind]: entry(), future: other } }) })
    try {
      expect(await controller.setAdvisorEntry(kind, { enabled: false })).toBe(true)
      expect(calls).toHaveLength(1)
      expect(calls[0]?.revision).toBe(4)
      // The whole field is replaced, not a `['advisors', kind]` sub-path: a
      // legacy array document rejects the sub-path as an out-of-range index.
      expect(calls[0]?.ops).toEqual([{
        op: 'set',
        path: ['advisors'],
        value: { [kind]: entry({ enabled: false }), future: other },
      }])
      expect(controller.store.getSnapshot()).toMatchObject({
        advisors: { [kind]: entry({ enabled: false }), future: other }, advisorWrite: 'saved', advisorPending: undefined,
      })
    } finally { controller.dispose() }
  })

  it('writes the whole advisors field so a legacy array document accepts the change', async () => {
    // The Host validates a sub-path against the value it currently holds. With
    // `advisors: []` stored, `['advisors', 'general-text']` is an array index
    // and is refused with `Config array index "general-text" is out of range`,
    // which the page surfaced as "could not confirm the change". Replacing the
    // field also performs the migration the read path already assumed.
    const { controller, calls } = controllerFor({ value: section({ advisors: [] as never }) })
    try {
      expect(await controller.setAdvisorEntry(FIRST_KIND, { provider: 'deepseek', enabled: true })).toBe(true)
      expect(calls[0]?.ops).toHaveLength(1)
      expect(calls[0]?.ops[0]).toMatchObject({ op: 'set', path: ['advisors'] })
      expect(controller.store.getSnapshot().advisors[FIRST_KIND]).toMatchObject({ provider: 'deepseek', enabled: true })
    } finally { controller.dispose() }
  })

  it('retries one entry conflict and reports a second refusal without claiming the toggle landed', async () => {
    const retried = controllerFor({ refusals: 1 })
    try {
      expect(await retried.controller.setAdvisorEntry(FIRST_KIND, { enabled: false })).toBe(true)
      expect(retried.calls.map(call => call.revision)).toEqual([4, 5])
      expect(retried.controller.store.getSnapshot().advisorWrite).toBe('saved')
    } finally { retried.controller.dispose() }
    const refused = controllerFor({ refusals: 2 })
    try {
      expect(await refused.controller.setAdvisorEntry(FIRST_KIND, { enabled: false })).toBe(false)
      expect(refused.calls).toHaveLength(2)
      expect(refused.controller.store.getSnapshot()).toMatchObject({ advisorWrite: 'failed', advisors: { [FIRST_KIND]: entry() } })
    } finally { refused.controller.dispose() }
  })

  it('does not claim a refused mode write or admit a combined mode', async () => {
    const { controller, formWrites } = controllerFor({ formLanded: false })
    try {
      await controller.setAdvisoryMode('proactive')
      expect(controller.store.getSnapshot()).toMatchObject({ advisoryMode: 'tool', advisorySettingWrite: 'failed' })
      await controller.setAdvisoryMode('both' as never)
      expect(formWrites).toEqual([{ field: 'advisoryMode', value: 'proactive' }])
    } finally { controller.dispose() }
  })

  it('blocks writes to read-only or unsupported settings and ignores unregistered kinds', async () => {
    for (const options of [{ writable: false }, { value: { teams: [], selections: [] } }]) {
      const { controller, calls, formWrites } = controllerFor(options)
      try {
        if ('writable' in options) {
          await controller.setAdvisoryMode('proactive')
          expect(formWrites).toEqual([])
        }
        expect(await controller.setAdvisorEntry(FIRST_KIND, { enabled: false })).toBe(false)
        expect(calls).toEqual([])
      } finally { controller.dispose() }
    }
    const { controller, calls } = controllerFor()
    try {
      expect(await controller.setAdvisorEntry('not-a-kind', { enabled: true })).toBe(false)
      expect(calls).toEqual([])
      const injected = controller.inject()
      for (const writer of ['setAdvisorEntry', 'setAdvisoryMode'] as const) expect(typeof injected[writer]).toBe('function')
      expect('setAdvisorEnabled' in injected).toBe(false)
    } finally { controller.dispose() }
  })
})

const PROVIDERS: AdvisorSettingsViewProps['providers'] = [
  { id: 'deepseek', name: 'DeepSeek', models: [
    { id: 'deepseek-chat', name: 'DeepSeek Chat', efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] },
    { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', efforts: [{ id: 'medium', name: 'Medium' }] },
  ] },
  { id: 'other', name: 'Other Provider', models: [{ id: 'plain', name: 'Plain Model', efforts: [] }] },
]

function viewProps(overrides: Partial<AdvisorSettingsViewProps> = {}): AdvisorSettingsViewProps {
  return {
    advisors: { [FIRST_KIND]: entry() }, advisorsSupported: true, mode: 'tool',
    providers: PROVIDERS, catalogue: 'ready', cataloguePartial: false, loadCatalogue: vi.fn(),
    write: 'idle', pending: undefined, settingWrite: 'idle', settingPending: undefined, disabled: false,
    t: key => zh[key], onEntry: vi.fn(), onMode: vi.fn(), ...overrides,
  }
}
function mount(initial: AdvisorSettingsViewProps, controlled = false) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  function Controlled() {
    const [mode, setMode] = useState(initial.mode)
    return <AdvisorSettingsView {...initial} mode={mode} onMode={next => { initial.onMode(next); setMode(next) }} />
  }
  const render = (props: AdvisorSettingsViewProps) => { act(() => { root.render(<AdvisorSettingsView {...props} />) }) }
  if (controlled) act(() => { root.render(<Controlled />) })
  else render(initial)
  return { host, render, unmount: () => { act(() => { root.unmount() }); host.remove(); vi.unstubAllGlobals() } }
}

/** The actual kind card's picker triggers; their menus portal outside the host. */
function pickers(host: HTMLElement, kind = FIRST_KIND): HTMLButtonElement[] {
  const label = ADVISOR_KINDS.find(spec => spec.kind === kind)!.label
  const group = [...host.querySelectorAll<HTMLElement>('[role="group"]')]
    .find(node => node.getAttribute('aria-label') === label)!
  return [...group.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')]
}

/** Choose through the shipped Menu rather than invoking the component callback. */
async function choose(host: HTMLElement, picker: HTMLButtonElement, label: string): Promise<void> {
  act(() => { picker.click() })
  expect(picker.getAttribute('aria-expanded')).toBe('true')
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find(node => node.textContent === label)
  expect(option, `portalled picker option ${label}`).toBeDefined()
  expect(host.contains(option!)).toBe(false)
  await act(async () => { option!.click(); await Promise.resolve() })
  expect(picker.getAttribute('aria-expanded')).toBe('false')
}

describe('the fixed-kind Advisor settings page', () => {
  it('renders one route card per registered kind and no member or budget controls', () => {
    const { host, unmount } = mount(viewProps({ advisors: { ...viewProps().advisors, unknown: entry() } }))
    try {
      // One card per kind plus the consultation mode card; the deployment-wide
      // gate card is gone, so nothing else is a section.
      expect(host.querySelectorAll('section')).toHaveLength(ADVISOR_KINDS.length + 1)
      const groups = [...host.querySelectorAll<HTMLElement>('[role="group"]')]
      expect(groups).toHaveLength(ADVISOR_KINDS.length)
      ADVISOR_KINDS.forEach(spec => {
        const group = groups.find(node => node.getAttribute('aria-label') === spec.label)!
        const card = group.closest('section')!
        expect(card.textContent).toContain(spec.label)
        expect(card.textContent).toContain(spec.description)
        expect(card.querySelector('[role="switch"]')?.getAttribute('aria-label')).toBe(`${zh.advisorEnabled}: ${spec.label}`)
        expect(pickers(host, spec.kind)).toHaveLength(3)
        for (const label of [zh.provider, zh.model, zh.effort]) expect(group.textContent).toContain(label)
      })
      expect(host.querySelectorAll('[role="switch"]')).toHaveLength(ADVISOR_KINDS.length)
      expect(host.querySelectorAll('button:not([role="switch"])')).toHaveLength(ADVISOR_KINDS.length * 3)
      expect(host.querySelector('input:not([type="radio"]), select, textarea')).toBeNull()
      for (const key of ['advisorAdd', 'advisorDelete', 'advisorEdit', 'advisorName', 'advisorType', 'advisorBudgetTitle', 'advisorEverySteps', 'advisorFinalReview', 'advisorTimeoutMs', 'advisorMaxContextChars', 'advisorMaxOutputTokens']) {
        expect(host.textContent).not.toContain((zh as Record<string, string>)[key] ?? key)
      }
      expect(host.textContent).not.toContain('unknown')
    } finally { unmount() }
  })

  it.each(ADVISOR_KINDS.map(spec => [spec.kind, spec.label]))('toggles %s through its kind key with confirmed readback', (kind, label) => {
    const props = viewProps({ advisors: {} })
    const { host, render, unmount } = mount(props)
    try {
      const toggle = [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
        .find(button => button.getAttribute('aria-label') === `${zh.advisorEnabled}: ${label}`)!
      expect(toggle.getAttribute('aria-checked')).toBe('false')
      expect(toggle.disabled).toBe(false)
      act(() => { toggle.click() })
      expect(props.onEntry).toHaveBeenCalledExactlyOnceWith(kind, { enabled: true })
      render({ ...props, advisors: { [kind]: entry() } })
      expect(toggle.getAttribute('aria-checked')).toBe('true')
      act(() => { toggle.click() })
      expect(props.onEntry).toHaveBeenLastCalledWith(kind, { enabled: false })
    } finally { unmount() }
  })

  it.each(ADVISOR_KINDS.map(spec => [spec.kind]))('writes and reads back %s routes through portalled pickers, unlocking dependencies only after confirmation', async (kind) => {
    let props = viewProps({ advisors: { [kind]: entry({ provider: '', model: '', thinkingEffort: '' }) } })
    const { host, render, unmount } = mount(props)
    const confirm = (patch: Partial<AdvisorEntry>) => {
      props = { ...props, advisors: { ...props.advisors, [kind]: { ...props.advisors[kind]!, ...patch } } }
      render(props)
    }
    try {
      expect(pickers(host, kind).map(button => button.disabled)).toEqual([false, true, true])
      await choose(host, pickers(host, kind)[0]!, 'DeepSeek')
      expect(props.onEntry).toHaveBeenLastCalledWith(kind, { provider: 'deepseek', model: '', thinkingEffort: '' })
      expect(pickers(host, kind)[0]!.textContent).toContain(zh.advisorRouteUnset)
      expect(pickers(host, kind)[1]!.disabled).toBe(true)
      confirm({ provider: 'deepseek', model: '', thinkingEffort: '' })
      expect(pickers(host, kind)[0]!.textContent).toContain('DeepSeek')
      expect(pickers(host, kind).map(button => button.disabled)).toEqual([false, false, true])

      await choose(host, pickers(host, kind)[1]!, 'DeepSeek Chat')
      expect(props.onEntry).toHaveBeenLastCalledWith(kind, { model: 'deepseek-chat', thinkingEffort: '' })
      expect(pickers(host, kind)[1]!.textContent).toContain(zh.advisorRouteUnset)
      expect(pickers(host, kind)[2]!.disabled).toBe(true)
      confirm({ model: 'deepseek-chat', thinkingEffort: '' })
      expect(pickers(host, kind)[1]!.textContent).toContain('DeepSeek Chat')
      expect(pickers(host, kind).map(button => button.disabled)).toEqual([false, false, false])

      await choose(host, pickers(host, kind)[2]!, 'High')
      expect(props.onEntry).toHaveBeenLastCalledWith(kind, { thinkingEffort: 'high' })
      expect(pickers(host, kind)[2]!.textContent).toContain(zh.effortDefault)
      confirm({ thinkingEffort: 'high' })
      expect(pickers(host, kind)[2]!.textContent).toContain('High')
      expect(props.onEntry).toHaveBeenCalledTimes(3)
      expect(props.onMode).not.toHaveBeenCalled()
    } finally { unmount() }
  })

  it('clears effort on a model change, and model plus effort on a provider change, after Host readback', async () => {
    const props = viewProps()
    const { host, render, unmount } = mount(props)
    try {
      await choose(host, pickers(host)[1]!, 'DeepSeek Reasoner')
      expect(props.onEntry).toHaveBeenLastCalledWith(FIRST_KIND, { model: 'deepseek-reasoner', thinkingEffort: '' })
      expect(pickers(host)[1]!.textContent).toContain('DeepSeek Chat')
      expect(pickers(host)[2]!.textContent).toContain('High')
      render({ ...props, advisors: { [FIRST_KIND]: entry({ model: 'deepseek-reasoner', thinkingEffort: '' }) } })
      expect(pickers(host)[1]!.textContent).toContain('DeepSeek Reasoner')
      expect(pickers(host)[2]!.textContent).toContain(zh.effortDefault)
      await choose(host, pickers(host)[2]!, 'Medium')
      expect(props.onEntry).toHaveBeenLastCalledWith(FIRST_KIND, { thinkingEffort: 'medium' })
      render({ ...props, advisors: { [FIRST_KIND]: entry({ model: 'deepseek-reasoner', thinkingEffort: 'medium' }) } })

      await choose(host, pickers(host)[0]!, 'Other Provider')
      expect(props.onEntry).toHaveBeenLastCalledWith(FIRST_KIND, { provider: 'other', model: '', thinkingEffort: '' })
      expect(pickers(host)[1]!.textContent).toContain('DeepSeek Reasoner')
      expect(pickers(host)[2]!.textContent).toContain('Medium')
      render({ ...props, advisors: { [FIRST_KIND]: entry({ provider: 'other', model: '', thinkingEffort: '' }) } })
      expect(pickers(host)[0]!.textContent).toContain('Other Provider')
      expect(pickers(host)[1]!.textContent).toContain(zh.advisorRouteUnset)
      expect(pickers(host)[2]!.textContent).toContain(zh.effortDefault)
      expect(pickers(host)[2]!.disabled).toBe(true)
      await choose(host, pickers(host)[1]!, 'Plain Model')
      expect(props.onEntry).toHaveBeenLastCalledWith(FIRST_KIND, { model: 'plain', thinkingEffort: '' })
      render({ ...props, advisors: { [FIRST_KIND]: entry({ provider: 'other', model: 'plain', thinkingEffort: '' }) } })
      expect(pickers(host)[1]!.textContent).toContain('Plain Model')
      expect(pickers(host)[2]!.disabled).toBe(true)
    } finally { unmount() }
  })

  it.each(ADVISOR_KINDS.map(spec => [spec.kind]))('keeps a disabled kind\'s routes editable without losing stored values', (kind) => {
    // The switch says whether consultation runs; the route is configuration and
    // must stay editable either way. Coupling them forced "turn it on first",
    // and left no way to configure a route before enabling.
    const props = viewProps({ advisors: { [kind]: entry({ enabled: false }) } })
    const { host, render, unmount } = mount(props)
    try {
      expect(pickers(host, kind).map(button => button.disabled)).toEqual([false, false, false])
      expect(pickers(host, kind).map(button => button.textContent)).toEqual([
        expect.stringContaining('DeepSeek'), expect.stringContaining('DeepSeek Chat'), expect.stringContaining('High'),
      ])
      act(() => { pickers(host, kind)[0]!.click() })
      expect(document.querySelector('[role="menuitem"]')).not.toBeNull()
      render({ ...props, advisors: { [kind]: entry() } })
      expect(pickers(host, kind).map(button => button.disabled)).toEqual([false, false, false])
    } finally { unmount() }
  })

  it('leaves every kind switch and route operable with all kinds off', () => {
    // No deployment-wide switch can lock the page: with every kind disabled the
    // kind switches are still the way back on, and the routes stay editable so a
    // route can be chosen before consultation is switched on.
    const advisors = Object.fromEntries(ADVISOR_KINDS.map(spec => [spec.kind, entry({ enabled: false })]))
    const props = viewProps({ advisors })
    const { host, unmount } = mount(props)
    try {
      const switches = [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
      expect(switches).toHaveLength(ADVISOR_KINDS.length)
      expect(switches.every(button => !button.disabled)).toBe(true)
      expect(switches.every(button => button.getAttribute('aria-checked') === 'false')).toBe(true)
      act(() => { switches[0]!.click() })
      expect(props.onEntry).toHaveBeenCalledExactlyOnceWith(ADVISOR_KINDS[0]!.kind, { enabled: true })
      for (const spec of ADVISOR_KINDS) {
        // Routes stay editable with every kind switched off.
        expect(pickers(host, spec.kind).map(button => button.disabled)).toEqual([false, false, false])
        expect(pickers(host, spec.kind)[1]!.textContent).toContain('DeepSeek Chat')
      }
      // The mode card is a separate decision and is never gated on the kinds.
      const radios = [...host.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')]
      expect(radios.every(radio => !radio.disabled)).toBe(true)
    } finally { unmount() }
  })

  it.each(['idle', 'loading', 'error'] as const)('disables all route fields for a %s catalogue and reports a total failure', (catalogue) => {
    const props = viewProps({ catalogue })
    const { host, unmount } = mount(props)
    try {
      for (const spec of ADVISOR_KINDS) expect(pickers(host, spec.kind).every(button => button.disabled)).toBe(true)
      expect(pickers(host)[1]!.textContent).toContain('DeepSeek Chat')
      act(() => { pickers(host).forEach(button => { button.click() }) })
      expect(props.onEntry).not.toHaveBeenCalled()
      expect(document.querySelector('[role="menuitem"]')).toBeNull()
      if (catalogue === 'idle') expect(props.loadCatalogue).toHaveBeenCalledTimes(1)
      else expect(props.loadCatalogue).not.toHaveBeenCalled()
      const alerts = [...host.querySelectorAll('[role="alert"]')]
      if (catalogue === 'error') {
        expect(alerts).toHaveLength(ADVISOR_KINDS.length)
        expect(alerts.every(alert => alert.textContent === zh.modelsFailed)).toBe(true)
      } else expect(alerts).toHaveLength(0)
    } finally { unmount() }
  })

  it('shows partial catalogue status without blocking usable routes', async () => {
    const props = viewProps({ cataloguePartial: true })
    const { host, unmount } = mount(props)
    try {
      const notices = [...host.querySelectorAll('[role="status"]')].filter(node => node.textContent === zh.modelsPartial)
      expect(notices).toHaveLength(ADVISOR_KINDS.length)
      expect(pickers(host).map(button => button.disabled)).toEqual([false, false, false])
      expect(host.querySelector('[role="alert"]')).toBeNull()
      await choose(host, pickers(host)[2]!, 'Low')
      expect(props.onEntry).toHaveBeenLastCalledWith(FIRST_KIND, { thinkingEffort: 'low' })
    } finally { unmount() }
  })

  it.each([
    entry({ provider: 'missing-provider', model: 'missing-model', thinkingEffort: 'missing-effort' }),
    entry({ model: 'missing-model', thinkingEffort: 'missing-effort' }),
    entry({ thinkingEffort: 'missing-effort' }),
  ])('preserves an unavailable stored route rather than showing it as unset: %j', (stored) => {
    const props = viewProps({ advisors: { [FIRST_KIND]: stored } })
    const { host, unmount } = mount(props)
    try {
      const labels = pickers(host).map(button => button.textContent)
      expect(labels[0]).toContain(stored.provider === 'deepseek' ? 'DeepSeek' : stored.provider)
      expect(labels[1]).toContain(stored.model === 'deepseek-chat' ? 'DeepSeek Chat' : stored.model)
      expect(labels[2]).toContain(stored.thinkingEffort)
      expect(props.onEntry).not.toHaveBeenCalled()
    } finally { unmount() }
  })

  it('offers exactly tool and proactive radios that remain mutually exclusive', () => {
    const props = viewProps()
    const { host, unmount } = mount(props, true)
    try {
      const radios = [...host.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')]
      expect(radios.map(radio => radio.value)).toEqual(['tool', 'proactive'])
      expect(radios.map(radio => radio.checked)).toEqual([true, false])
      act(() => { radios[1]!.click() })
      expect(props.onMode).toHaveBeenLastCalledWith('proactive')
      expect(radios.map(radio => radio.checked)).toEqual([false, true])
      act(() => { radios[0]!.click() })
      expect(props.onMode).toHaveBeenLastCalledWith('tool')
      expect(radios.map(radio => radio.checked)).toEqual([true, false])
      expect(host.querySelectorAll('input:checked')).toHaveLength(1)
    } finally { unmount() }
  })

  it.each([
    { disabled: true },
    { write: 'saving' as const },
    { settingWrite: 'saving' as const },
    { write: 'saving' as const, pending: FIRST_KIND },
    { settingWrite: 'saving' as const, settingPending: 'advisoryMode' },
    { pending: FIRST_KIND },
    { settingPending: 'advisoryMode' },
  ])('locks every write control while read-only or saving: %j', (overrides) => {
    const props = viewProps(overrides)
    const { host, unmount } = mount(props)
    try {
      const controls = [...host.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')]
      expect(controls.every(control => control.disabled)).toBe(true)
      act(() => { controls.forEach(control => control.click()) })
      expect(props.onEntry).not.toHaveBeenCalled()
      expect(props.onMode).not.toHaveBeenCalled()
      expect(host.querySelector('[role="status"]')?.textContent).toBe(overrides.disabled ? zh.readOnly : zh.saving)
    } finally { unmount() }
  })

  it('reports confirmed saves and failed writes independently of the stored values', () => {
    const { host, render, unmount } = mount(viewProps())
    try {
      expect(host.querySelector('[role="status"]')?.textContent).toBe('')
      for (const write of ['write', 'settingWrite'] as const) {
        render(viewProps({ [write]: 'saved' }))
        expect(host.querySelector('[role="status"]')?.textContent).toBe(zh.advisorSaved)
        render(viewProps({ [write]: 'failed' }))
        expect(host.querySelector('[role="status"]')?.textContent).toBe(zh.advisorSaveFailed)
        expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true')
      }
    } finally { unmount() }
  })

  it('keeps the stored route after a requested picker write fails', async () => {
    const props = viewProps()
    const { host, render, unmount } = mount(props)
    try {
      await choose(host, pickers(host)[0]!, 'Other Provider')
      expect(props.onEntry).toHaveBeenCalledExactlyOnceWith(FIRST_KIND, { provider: 'other', model: '', thinkingEffort: '' })
      render({ ...props, write: 'saving', pending: FIRST_KIND })
      expect(pickers(host).every(button => button.disabled)).toBe(true)
      render({ ...props, write: 'failed' })
      expect(host.querySelector('[role="status"]')?.textContent).toBe(zh.advisorSaveFailed)
      expect(pickers(host).map(button => button.textContent)).toEqual([
        expect.stringContaining('DeepSeek'), expect.stringContaining('DeepSeek Chat'), expect.stringContaining('High'),
      ])
      expect(pickers(host).map(button => button.disabled)).toEqual([false, false, false])
    } finally { unmount() }
  })

  it('offers no writable controls when the host does not expose advisor settings', () => {
    const { host, unmount } = mount(viewProps({ advisorsSupported: false }))
    try {
      expect(host.querySelector('[role="status"]')?.textContent).toBe(zh.advisorUnavailable)
      expect(host.querySelector('button, input')).toBeNull()
    } finally { unmount() }
  })
})

describe('advisor copy', () => {
  it('ships the required settings labels in both languages and distinguishes the two modes', () => {
    for (const key of ['advisorEnabled', 'provider', 'model', 'effort', 'advisorRouteUnset', 'effortDefault', 'modelsFailed', 'modelsPartial', 'advisorModeTitle', 'advisorModeHint', 'advisorModeTool', 'advisorModeToolHint', 'advisorModeProactive', 'advisorModeProactiveHint'] as const) {
      expect(zh[key].trim(), key).not.toBe('')
      expect(en[key].trim(), key).not.toBe('')
    }
    expect(en.advisorModeTool).not.toBe(en.advisorModeProactive)
    expect(zh.advisorModeTool).not.toBe(zh.advisorModeProactive)
  })
})
