import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import { parse } from 'yaml'
import { Config } from '../src/config.ts'

const namespace = 'agent-team-presets'

it('updates the live Watchdog reference and restores the saved override on the next boot', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'team-watchdog-settings-')))
  const dir = join(home, 'profiles', 'test')
  const bundleName = 'watchdog-settings-test'
  const installAnchor = join(home, 'package.json')
  const patchPath = join(dir, 'cordis.patch.yml')
  const basePath = join(dir, 'cordis.yml')
  const profile: ProfileContext = {
    name: 'test', startedBundles: [bundleName], dir, patchPath, installAnchor,
    cwd: home, home, overlays: [], overlayPaths: [], telemetryDisabledEnv: undefined,
  }
  let ctx: Context | undefined
  let live: Config | undefined
  let activations = 0

  try {
    initProfile(dir, [bundleName])
    writeFileSync(installAnchor, '{"name":"test-installation"}\n')
    writeFileSync(basePath, '[]\n')
    const bundle = join(dir, 'node_modules', bundleName)
    mkdirSync(bundle, { recursive: true })
    writeFileSync(join(bundle, 'package.json'), JSON.stringify({
      name: bundleName, version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } },
    }))
    writeFileSync(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: 'config-editor', name: 'cordis:editor' },
      { id: 'settings', name: 'cordis:settings' },
      { id: namespace, name: 'cordis:team-presets-config', config: { teams: [], selections: [] } },
    ] }]))

    const start = () => boot('test', basePath, readProfilePatches('test', profile), root => {
      root.provide('profileContext', profile)
      root.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
      Object.assign(root.loader.builtins, {
        editor: ConfigEditor,
        settings: Settings,
        'team-presets-config': {
          Config,
          apply(_ctx: Context, config: Config) { live = config; activations++ },
        },
      })
    })
    const describe = (host: Context) => host.settings.describe().find(row => row.ns === namespace)!

    ctx = await start()
    const current = live!.watchdogEnabled
    expect(current.get()).toBe(true)
    expect(describe(ctx).value).toMatchObject({ watchdogEnabled: true })

    await ctx.settings.mutate(namespace, [{ op: 'set', path: ['watchdogEnabled'], value: false }], describe(ctx).revision)
    expect(activations).toBe(1)
    expect(current.get()).toBe(false)
    expect(describe(ctx).value).toMatchObject({ watchdogEnabled: false, teams: [], selections: [] })
    expect(parse(readFileSync(patchPath, 'utf8'))).toContainEqual(
      expect.objectContaining({ id: namespace, config: expect.objectContaining({ watchdogEnabled: false }) }),
    )

    await ctx.fiber.dispose()
    ctx = await start()
    expect(activations).toBe(2)
    expect(live!.watchdogEnabled.get()).toBe(false)
    expect(describe(ctx).value).toMatchObject({ watchdogEnabled: false })
    await ctx.settings.mutate(namespace, [{ op: 'set', path: ['watchdogEnabled'], value: true }], describe(ctx).revision)
    expect(live!.watchdogEnabled.get()).toBe(true)
  } finally {
    try { await ctx?.fiber.dispose() }
    finally { rmSync(home, { recursive: true, force: true }) }
  }
})
