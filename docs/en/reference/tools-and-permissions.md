# Tools and permissions

Root Sessions expose the Team preset and Team Skill tools below, `spawn_team_member` once a Team is applied, and `consult_advisor` only while advisor consultation is enabled for the Session; every captain and member role also carries its own tool policy. This page records that tool surface, the two policy modes, the guarantee a member's first turn depends on, and where the allow-list stops.

[中文](<../../zh/reference/tools-and-permissions.md>) · [Documentation index](../index.md) · [README](../../../README.md)

## Agent-facing tools

Root sessions register tools allowing agents to inspect and update presets and skills programmatically, subject to tool policies.

### Team tools

- **`get_team_preset`**: Reads the active or specified Team preset, returning its purpose, role descriptions, prompts, roster, and settings revision.
- **`update_team_preset`**: Updates team/captain descriptions and member prompts/descriptions using compare-and-set revision checks. Requires direct human turn and Host approval. Returns `team-busy` if affected members are currently active.
- **`spawn_team_member`**: Registered on a Session while a Team is applied; the captain uses it to create one member instance from the applied roster, with the member's route, prompt, tool policy, and assigned Team Skills applied before its first request.

### Advisor tool

- **`consult_advisor`**: Asks an advisor for a second opinion on the Session's work and returns its advice as text. Registered **only** when both switches are on — the global advisor switch and this Session's consultation gate — and only in `tool` intervention mode; in `proactive` mode the Runtime reviews instead and this tool is absent. Root Session only. The advisor receives no tools and cannot read the workspace, run a command, or change a file; see [Advisor consultation](../guide/advisor.md).

### Team Skill tools

- **`list_team_skills`**: Lists installed private Team Skills, origins, dependencies, and role assignment status.
- **`assign_team_skill`**: Assigns one Team Skill to a role in a Team (isolated to that agent scope).
- **`unassign_team_skill`**: Removes a Team Skill assignment from a role.
- **`remove_team_skill`**: Deletes a Team Skill from the library, enforcing blocker checks.
- **`set_team_skill_dependencies`**: Sets or clears an editable Team Skill's dependency declaration (`executables`, `mcpServers`, `otherSkills`) from a complete `dependencies_json` value; read it back with `list_team_skills`.

The preset tools act on the Team record in the active profile's configuration rather than on the shipped catalog: an edit through `update_team_preset` changes the Team this profile runs and never rewrites a built-in preset. `spawn_team_member` creates a member instance from the applied Team roster. The Skill tools act on the private library described in [Team Skills](../guide/team-skills.md), which is also where their assignment rules come from.

## Policy modes

A captain and each member carry a policy of their own. There are two modes:

| Mode | What it permits |
|---|---|
| **Default: all tools** | No allow-list restriction beyond deployment permissions and role rules. |
| **Custom allowed tools** | Inherited host tools are filtered by the allow-list. Select `send_message` and `list_agents` in a member's allow-list to let that member actively message its collaborators and view the roster. |

Captain and member allow-lists apply independently. Selecting `send_message` or `list_agents` keeps the host tool provided by that member's Agent preset. The host resolves message targets within the caller's own collaboration tree.

**The `skill` tool is always admitted, and is not offered as a choice.** It publishes the catalog and loads instruction text rather than granting a capability, and the Host withholds that whole catalog from an Agent that cannot see it. A custom allow-list therefore cannot remove it, and the settings page does not list it: a checkbox for it would be a control that can never do anything. Documents written by an earlier version that still name it keep loading unchanged — the entry is admitted implicitly, never reported as unavailable, and never needs removing.

## Custom allow-lists on PTC sessions

**Custom tool allow-lists work on PTC by giving that Session its own native surface.** The Host cannot restore an inherited executor after a release, so the plugin never releases one: on a PTC preset it mounts the Harness native tool executor on the Session's Agent scope and leaves the deployment executor alone. The trade-off is deliberate — that Session stops using `run_code` for the rest of its life, while other Sessions and the all-tools mode keep PTC. If mounting fails, or the surface still exposes the PTC transport afterwards, the application is refused and nothing is left behind, because no executor was ever released.

## What a member's first turn guarantees

An assigned Team Skill is only useful if the member can load it on the turn that asks for it, so the plugin makes the registration part of member creation rather than a background step:

- **Members**: the creation edge awaits that Agent's own registration before it completes. A role that holds assigned Team Skills but whose deployment cannot publish them — no skill service composed, the private library unreadable, or the registration refused — is **refused at creation** with the reason, instead of starting with an empty catalog while every surface says the skill is bound. Roles with no assignment keep working on deployments that compose no skill service.
- **The captain**: the same registration is performed inside the Session's creation edge, after the Team application it depends on. A captain whose assignment cannot be published does not refuse the Team — a Session that is already running must not lose its capability policy — and the failure is reported at the Agent identity.
- **Unreadable library is not an empty library.** When the private store cannot be opened the plugin cannot even enumerate a role's bindings, so it refuses member creation rather than reading the unknown as "no assignment". Repair the library path (or start again) to recover.

## Security boundaries

- The allow-list is **not a filesystem, process, or network sandbox**. Allowed tools (such as bash) retain their native capabilities. Maintain appropriate Harness sandbox and approval policies.
- Custom policy mode disallows general-purpose `run_code` and ordinary `subagent` / `workflow` delegation to preserve strict policy contracts. Use preset Team members for delegation.
- Managed members require their durable configuration on resume. Missing or corrupted records are refused loud rather than falling back to unrestricted defaults.

## Related

- [Install](../guide/install.md) — the requirements a policy relies on, including the PTC constraint above
- [Using Teams](../guide/using-teams.md) — where the captain's and each member's policy is edited
- [Team Skills](../guide/team-skills.md) — the private library these tools read and write
- [Troubleshooting](troubleshooting.md) — when a policy refusal or a missing dependency blocks the work
- [Documentation index](../index.md) — every document by topic
