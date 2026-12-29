# Documentation

Entry point for the `dsh-agent-team-presets` documentation. The [README](../../README.md) is the overview and install entry; everything that goes deeper starts here.

[中文](<../zh/index.md>)

## Start here

| If you want to… | Read |
|---|---|
| Install the plugin and see it work, screen by screen | [Getting started](guide/getting-started.md) — the illustrated walkthrough |
| Choose an install channel, pin a version, upgrade safely | [Install and upgrade](guide/install.md) |
| Configure a Team, its members, metadata, and categories | [Using Teams](guide/using-teams.md) |
| Understand the private Team Skill library and preset sharing | [Private Team Skills](guide/team-skills.md) |
| Add the subagent card badges | [Integrations](guide/integrations.md) |
| Review agent-facing tools, tool policies, and security boundaries | [Tools and permissions](reference/tools-and-permissions.md) |
| Set up a second opinion, or understand when it is worth one | [Advisor consultation](guide/advisor.md) |
| Understand what the Watchdog reports and what it never does | [Team Watchdog](guide/watchdog.md) |
| Diagnose a Team, member, or install problem | [Troubleshooting](reference/troubleshooting.md) |
| Know what the eleven built-in Teams contain and what each role is for | [Built-in Teams](builtin-teams.md) |
| Know which Team Skill a role receives, and what those skills do | [Built-in Team Skills](builtin-team-skills.md) |
| Work on the plugin itself | [Architecture and development](developer/architecture.md) |

## Document map

| Document | Covers | In the npm package |
|---|---|---|
| [README.md](../../README.md) · [中文](../../README.zh.md) | Overview, why, features, quick start, documentation map | yes |
| [docs/en/guide/getting-started.md](guide/getting-started.md) · [中文](../zh/guide/getting-started.md) | The illustrated walkthrough: picking a Team, editing members, the skill library, integrations | yes |
| [docs/en/guide/install.md](guide/install.md) · [中文](../zh/guide/install.md) | Install channels, registry choice, pinned versions, upgrade safety, verification | yes |
| [docs/en/guide/using-teams.md](guide/using-teams.md) · [中文](../zh/guide/using-teams.md) | Configuring a Team, the member panel, every field, display metadata, categories, search | yes |
| [docs/en/guide/team-skills.md](guide/team-skills.md) · [中文](../zh/guide/team-skills.md) | The private skill store, per-agent scope, import and scanning, dependency checks, preset sharing | yes |
| [docs/en/guide/integrations.md](guide/integrations.md) · [中文](../zh/guide/integrations.md) | Subagent card badges and the prebuilt replacement bundles | yes |
| [docs/en/guide/advisor.md](guide/advisor.md) · [中文](../zh/guide/advisor.md) | The advisor: the two switches, route configuration, on-demand vs periodic review, when a consultation is worth it, the transcript row, budgets | yes |
| [docs/en/guide/watchdog.md](guide/watchdog.md) · [中文](../zh/guide/watchdog.md) | The Watchdog: failure classification and recovery budgets, idle-wait detection, what it never does | yes |
| [docs/en/reference/tools-and-permissions.md](reference/tools-and-permissions.md) · [中文](../zh/reference/tools-and-permissions.md) | Agent-facing tools, policy modes, first-turn registration, security boundaries | yes |
| [docs/en/reference/troubleshooting.md](reference/troubleshooting.md) · [中文](../zh/reference/troubleshooting.md) | Configuration overrides, the built-in troubleshooting skill, common issues, known limitations | yes |
| [docs/en/developer/architecture.md](developer/architecture.md) · [中文](../zh/developer/architecture.md) | How the plugin integrates, source map, development commands | yes |
| [docs/en/developer/client-bundle-size.md](developer/client-bundle-size.md) · [中文](<../zh/developer/client-bundle-size.md>) | What the browser bundle contains, the Zod locale shrink, why code splitting was rejected | yes |
| [docs/en/builtin-teams.md](builtin-teams.md) · [中文](../zh/builtin-teams.md) | The eleven built-in presets: series, roles, intended use, restore semantics, where the record lives | yes |
| [docs/en/builtin-team-skills.md](builtin-team-skills.md) · [中文](../zh/builtin-team-skills.md) | The fourteen shipped Team Skills: categories, default bindings per role, local overrides, scope | yes |
| `docs/internal/` | Development notes, audits, acceptance and release evidence | no — local working material, excluded from the repository |

Every public document above ships with the package, together with the screenshots it references. `docs/internal/` is excluded from the repository itself and is never linked from a public page.

## Conventions used in these documents

- **Team names** are rendered in English in the English documents, with the stable stored identity next to them, for example Lightweight Development Team `builtin-lightweight`. The shipped records keep their original names; the identity is what a configuration file, an export, or a bug report should quote.
- **Role names** are the exact stored names (`team-lead`, `executor`, `repository-specialist`). They are what a default skill binding matches on, so they are quoted verbatim rather than translated.
- **Skill ids** are the kebab-case names the model uses (`git-release-hygiene`); the Chinese column is a display name only.
- English documents live under `docs/en/` and Chinese documents under `docs/zh/`; matching paths state the same facts.

## Related

- [Getting started](guide/getting-started.md)
- [Using Teams](guide/using-teams.md)
- [Built-in Teams](builtin-teams.md)
- [Advisor consultation](guide/advisor.md)
- [Team Watchdog](guide/watchdog.md)
- [Built-in Team Skills](builtin-team-skills.md)
