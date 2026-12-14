# Client bundle size

What the browser half ships, why it is the size it is, and the two reductions that were measured on the real build. Both address [issue #11](https://github.com/bloodarea/dsh-agent-team-presets/issues/11): `lib/client.js` was 1.29 MB for a plugin whose most common UI is one select control in the composer.

[中文](<../../zh/developer/client-bundle-size.md>) · [Documentation index](../index.md) · [Architecture](architecture.md) · [README](../../../README.md)

## What is actually in the bundle

Measured on the 0.3.5 artifact, not estimated:

| Part | Bytes | Share |
|---|---|---|
| Zod locale message tables (60 unused languages) | 273,985 | 20.3% |
| Everything else (Zod core + the management UI) | 1,076,763 | 79.7% |
| **`lib/client.js` total** | **1,350,748** | |

The locale tables are dead code by construction. Zod re-exports all 61 languages from its public API (`zod/v4/classic/external.js` has `export * as locales`, and `v4/core` and `v4/mini` do the same), so importing any part of Zod pulls every table in. Nothing in this plugin ever calls `z.config(z.locales.<lang>())`; the only reader is Zod's own `_ensureDefaultLocale()`, which is hard-wired to `en`.

The same tables reached the wire faces one layer earlier: `lib/typert.remote-client.js` carried 260,215 bytes of them (32.7% of that file) and `lib/typert.host.js` the same again.

## Reduction 1 — drop the 60 unused tables (shipped)

`tools/build.mjs` reroutes every non-English `zod/v4/locales/<lang>.js` to the English table while the build runs. The barrel (`locales/index.js`) and `en.js` stay as Zod ships them.

Measured on the real build:

| Artifact | Before | After | Saved |
|---|---|---|---|
| `lib/client.js` | 1,350,748 | 1,076,654 | 272,971 (20.2%) |
| `lib/typert.remote-client.js` | 795,642 | 536,533 | 259,109 (32.6%) |
| `lib/typert.host.js` | 795,806 | 536,697 | 259,109 (32.6%) |
| **Total** | **3,799,878** | **3,008,689** | **791,189 (20.8%)** |

Both columns come from the same source tree, built twice with `tools/build.mjs` swapped for its pre-shrink version, so the only variable is the locale shim. The committed `lib/` is byte-reproducible from `src/`: rebuilding the release commit with the unmodified build reproduces the published artifact exactly.

Three properties keep this from being a behaviour change:

- **Every language key survives.** `z.locales` still exports all 63 keys with 63 distinct factories, so `z.locales.de()` returns a callable table, not `undefined`. `tests/artifacts.spec.ts` guards this against the list Zod's own barrel declares.
- **The messages stay English.** Every stub returns the English `{ localeError }`, which is exactly what an unconfigured Zod already reports. No translation is lost that was ever reachable.
- **Validation is untouched.** The schemas, `.parse()` and `.safeParse()` paths are the same objects; only the message tables for languages nobody selected are gone.

The Presets UI translation is a separate thing and is not affected: `src/client/locales.ts` holds the `en`/`zh` copy for the settings page and the composer control, and is compiled from this package's own source.

One trap worth recording. The first version rerouted all 61 language modules to re-export the *same* English module. The bundler then collapsed Zod's entire `locales` namespace into one `default` re-export and all 63 keys disappeared. Each stub therefore owns a distinct default export and shares the English table through a local binding.

## Reduction 2 — defer the management screens (rejected, with the reason)

The plan was the same shape as every other bundle split: `React.lazy` plus `import()` for `TeamEditorView`, `TeamAgentView`, `TeamSkillsView`, `TeamImportDialog`, and `TeamCategoryManager`, so the composer's select does not pay for the settings back end.

The build does produce the chunks. The split still cannot ship, because of how the Harness client module loader resolves a sibling chunk:

1. `import('./TeamAgentView.tsx')` compiles to `require.async("./client.TeamAgentView.js")`, which the loader serves through `ClientModuleSystem.importChunk` — that path is fine, and it is why the chunks were emitted at all.
2. A module reachable from **both** the entry and a lazy chunk (here `team-presets-controller.ts`, `locales.ts`, and the section stylesheet) becomes a third, shared chunk, and rolldown links it from the entry with a **synchronous** `require("./client.team-presets-controller.js")`.
3. The loader's synchronous `require` only resolves the platform seed, already-materialized modules, and registered package factories. A chunk file has not arrived yet, so it throws:

```
client-modules: require("./client.team-presets-controller.js") missed the module table
```

That throw happens inside the bundle factory, before `apply()` — the plugin does not load at all, and the composer select disappears with it. Reproduced against the loader's own resolution rules with the real 717 KB entry the split produced.

The fix is not to abandon splitting — it is to keep every shared module in the ENTRY bundle and split only the leaf screens. Three worker-free ways to do that were measured:

| Approach | Result |
|---|---|
| `codeSplitting: false` | Rejected: also inlines the dynamic chunks, so nothing is deferred |
| Let the bundler split automatically | Rejected: the shared chunk appears and the entry requires it synchronously (the failure above) |
| Build the lazy screens as a SEPARATE entry, importing shared state through the package name | **Works** — verified below |

The third approach is the one that fits: the entry build keeps `import()` for the lazy screen, the screen is built as its own entry (so it never emits a shared chunk), and where it needs something the entry already owns it imports `dsh-agent-team-presets/client` instead of a relative path. `stripClientSuffix` maps that specifier to the package's own module-table row, which is already materialized when the chunk arrives — so shared state is one instance, not a copy.

Why this is not yet applied to this plugin: every lazy screen shares a module with the entry (`team-presets-controller.ts`, `locales.ts`, `TeamPresetsSection.module.css`, and for the roster pages `presets.ts`, `team-search.ts`, `team-catalog.ts`, `keyword-search.ts`, `FieldPicker.tsx`, `CategorySelect.tsx`). Only the six stylesheet and dictionary modules could move behind that boundary without touching component props, and the measured ceiling is:

| Plan | First-screen bytes | Saved |
|---|---|---|
| Single file today | 1,076,654 | — |
| Defer the five screens' own code only | 957,151 | 119,503 (11.1%) |
| Let the bundler split automatically | 980,830 | 96,947 (9.0%), plus 22,556 bytes duplicated |

So a working split is worth about 11% of the entry, not the 40% the file size suggests, because the screens are thin relative to the controller and the dictionaries they share with the composer. It is a real but separate change: it needs every lazy screen's prop types moved to a type-only module, and the six shared modules re-exported through the package's `./client` face.

## What the guards pin

The shrink is guarded at two levels, because a test that reads `lib/` only catches the mistake after someone rebuilds and commits the regression.

**At build time** (`tools/build.mjs`), two assertions fail the build itself:

- the installed zod must still have `v4/locales/index.js` and `v4/locales/en.js`, so a zod release that moves the barrel is a loud error instead of a shim that silently stops matching;
- after emitting, each of the three artifacts must contain at most one per-language message table, so a layout change that keeps the build green but restores the size is caught before publishing.

Both were verified to fail on purpose: disabling the hook produces `zod locale shrink did not apply to lib/client.js: 61 per-language message tables are still inlined`, and pointing the path at `v5/locales` produces the missing-barrel error.

**At test time**, `tests/artifacts.spec.ts` fails if:

- the `locales` namespace stops exporting the full key list, or two keys collapse onto one factory;
- the per-language table form comes back (the marker that the shim stopped applying, which would silently add ~270 KB);
- English is no longer present, which would mean the shrink took the default table with it;
- and a negative control proves the marker test can fail, so a green run means the shrink happened rather than that the regex never matched.

The size itself is not asserted: a byte count would break on any legitimate rebuild, and the property that matters is *which* tables are inlined, not the total.
