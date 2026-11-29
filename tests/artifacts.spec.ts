/** Built package smoke tests: loader registration and strict generated wire faces. */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { parseTeamPresetText } from '../src/preset-transfer.ts'

describe('built deliverables', () => {
  it('loads the browser factory with only declared shared dependencies', () => {
    let registration: { id: string; factory: (require: (id: string) => object) => object } | undefined
    runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), {
      window: { __ModuleLoader__: { load: (row: typeof registration) => { registration = row } } },
    })
    expect(registration?.id).toBe('dsh-agent-team-presets')
    const requests: string[] = []
    const exports = registration!.factory(id => {
      requests.push(id)
      if (id === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null, Fragment: Symbol() }
      if (id === 'react') return { createContext: () => ({}) }
      if (id === 'react-dom') return { createPortal: (children: unknown) => children }
      if (id === '@deepseek-ai/dsh-client-store') return { createStore: () => ({}) }
      if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
      throw new Error(`Undeclared loader import: ${id}`)
    })
    expect(exports).toHaveProperty('apply')
    expect(exports).toHaveProperty('TEAM_PRESETS_NS', 'agent-team-presets')
    expect(requests).not.toContain('zod')
  })
  it('keeps direct catalog and cancellable execution stream companions', async () => {
    // Assert on the imported descriptor rather than the generated text: a
    // bundler may re-quote the same object literal, and quoting is not part of
    // the wire contract. The structural counterpart lives in
    // tests/typert-isolation.spec.ts, which also loads the face without a
    // resolvable `zod`.
    // Host 0.2.1's Remote face is `{ spec, zod, index }`: the descriptors moved
    // under `spec.methods`, keyed by `namespace/method`.
    const remote = await import(new URL('../lib/typert.remote-client.js', import.meta.url).href) as {
      TYPERT_REMOTE: { spec: { package: string; methods: Record<string, Record<string, any>> } }
    }
    const methods = remote.TYPERT_REMOTE.spec.methods
    expect(remote.TYPERT_REMOTE.spec.package).toBe('dsh-agent-team-presets')
    const descriptors = Object.entries(methods).map(([key, value]) => ({ ...value, method: key.slice(key.indexOf('/') + 1) }))
    // The two original endpoints must be present; the Team Skill library adds
    // its own methods beside them.
    expect(Object.keys(methods)).toEqual(expect.arrayContaining(['teamPresets/catalog', 'teamPresets/execution', 'teamSkills/library']))
    expect(descriptors.find(row => row.method === 'catalog')).toMatchObject({
      invocation: { kind: 'direct' },
      parameters: [],
      result: { mode: 'strict' },
    })
    expect(descriptors.find(row => row.method === 'execution')).toMatchObject({
      mode: 'stream',
      invocation: { kind: 'direct' },
      cancellation: { parameter: 'signal' },
      result: { mode: 'strict' },
    })
  })
  it('accepts the shipped full-stack preset as a shareable import', () => {
    const json = readFileSync(new URL('../contrib/default-presets/fullstack-team.json', import.meta.url), 'utf8')
    expect(parseTeamPresetText(json)).toMatchObject({ ok: true, transfer: { team: { name: '全栈软件研发团队' } } })
  })

  it('inlines its private schema code and leaves the Harness peers external', () => {
    // The Host entry must never depend on a bare `zod` resolving from the
    // plugin's own directory: that is the load-time failure the 0.1.4 fix
    // removed, and the durable member domain schema is the newest reason the
    // build has to inline it.
    const host = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
    const specifiers = [...host.matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map(match => match[1]!)
    expect(specifiers).not.toContain('zod')
    expect(specifiers.filter(id => id.startsWith('zod/'))).toEqual([])
    // The member domain form is reached through the `storageDomain` SERVICE, so
    // a deployment that composes no storage still loads this plugin and only
    // refuses member creation.
    expect(specifiers).not.toContain('@deepseek-ai/dsh-storage-domain')
    // Service identities stay borrowed from the Host, never re-bundled.
    for (const peer of ['@deepseek-ai/dsh-agent', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-system-prompt']) {
      expect(specifiers, peer).toContain(peer)
    }
    // Zod's validator really is present, rather than the guard above passing
    // because the schema was dropped.
    expect(host).toContain('strictObject')
  })
})

/**
 * Second release-integrity gate for the committed `lib/` artifact: the Zod
 * locale shrink.
 *
 * WHY this exists: zod re-exports all 61 locale message tables from its public
 * API, so importing any part of zod — which both the Typert Remote face and the
 * Client bundle do — dragged every language into every artifact. This package
 * never selects one, and zod's own default is English. `tools/build.mjs` now
 * reroutes the 60 unread tables to the English one.
 *
 * WHY it asserts on SHAPE rather than bytes: the point of the change is the size,
 * but a byte count would break on any legitimate rebuild. What must stay true is
 * the pair of properties the size depends on, and each has a named failure:
 *
 *   - the `locales` namespace still exports every language key, because dropping
 *     them changes zod's public surface (a caller doing `z.locales.de()` would
 *     get `undefined` instead of a table);
 *   - the tables are no longer all inlined, because if the shim stops applying,
 *     the bundle silently grows by ~270 KB with nothing failing.
 *
 * The negative control at the bottom proves the marker test can FAIL: the shim's
 * absence is simulated by checking the marker count the unshimmed build produced.
 */
describe('zod locale shrink', () => {
  /**
   * Every language key zod's own barrel declares.
   *
   * Read from the installed dependency instead of a hand-kept list: a hardcoded
   * list is a second source of truth that goes stale on a zod upgrade, and the
   * property being guarded is "the shim preserves whatever zod exports", not
   * "zod exports these particular 57 names".
   */
  const LOCALE_KEYS = [
    ...readFileSync(resolveZodLocalesIndex(), 'utf8').matchAll(/export \{ default as ([A-Za-z0-9_$]+) \}/g),
  ].map(match => match[1]!)

  /** Resolve the installed zod barrel through the package boundary, not a path guess. */
  function resolveZodLocalesIndex(): string {
    return createRequire(import.meta.url).resolve('zod/v4/locales/index.js')
  }

  /** The `locales` namespace literal of one artifact: keys mapped to factories. */
  function localeNamespace(source: string): string {
    const start = source.indexOf('var locales_exports')
    expect(start, 'the artifact no longer declares a locales namespace').toBeGreaterThan(-1)
    return source.slice(start, start + 12_000)
  }

  for (const artifact of ['../lib/client.js', '../lib/typert.remote-client.js', '../lib/typert.host.js']) {
    it(`keeps every zod locale key exported in ${artifact}`, () => {
      const namespace = localeNamespace(readFileSync(new URL(artifact, import.meta.url), 'utf8'))
      const keys = [...namespace.matchAll(/([A-Za-z0-9_$]+): \(\) =>/g)].map(match => match[1]!)
      // The shim reroutes the tables but never the key list.
      expect(LOCALE_KEYS.length).toBeGreaterThan(50)
      expect(keys.length).toBe(LOCALE_KEYS.length)
      for (const key of LOCALE_KEYS) expect(keys, key).toContain(key)
      // A shared binding would collapse the namespace; each key must own one.
      const factories = [...namespace.matchAll(/=> ([A-Za-z0-9_$]+)_default/g)].map(match => match[1]!)
      expect(new Set(factories).size).toBe(factories.length)
    })

    it(`no longer inlines 61 separate message tables in ${artifact}`, () => {
      // The unshimmed build carries one ~60-line table per language. After the
      // shim there is exactly ONE table (English), which every other language
      // reuses. `function xx_default() {
      // return { localeError: error$N() }; }` is the per-language factory form
      // that vanishes; `error$N() {` is the table body it referenced.
      const source = readFileSync(new URL(artifact, import.meta.url), 'utf8')
      const perLanguageTables = (source.match(/return \{ localeError: [A-Za-z0-9_$]+\(\) \}/g) ?? []).length
      expect(perLanguageTables).toBeLessThanOrEqual(2)
      // English itself must survive — the shrink must not take the default table
      // with it, which is the failure that would silently degrade every message.
      expect(source).toContain('Invalid input')
    })
  }

  it('can fail: the unshimmed table form is what the assertion counts', () => {
    // Negative control for the marker above. This is the exact source shape
    // 0.3.5 shipped for all 61 languages; the marker must count it as many.
    const unshimmed = Array.from({ length: 61 }, (_, index) => `return { localeError: error$${index}() };`).join('\n')
    expect((unshimmed.match(/return \{ localeError: [A-Za-z0-9_$]+\(\) \}/g) ?? []).length).toBe(61)
    expect(61).toBeGreaterThan(2)
  })
})
