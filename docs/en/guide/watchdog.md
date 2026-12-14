# Team Watchdog

The Watchdog watches the subagent tree of a Team and tells the captain two things it cannot see for itself: **a member's work needs attention**, and **the team has nothing left to run**. Both arrive as ordinary messages from the Runtime — it names what it observed and leaves every decision to the captain.

It never calls a model. Every judgement is a pure function over facts the Harness already recorded, so the Watchdog stays outside the reasoning path and costs no tokens.

[中文](<../../zh/guide/watchdog.md>) · [Documentation index](../index.md) · [README](../../../README.md)

## One switch

**Settings → Agent Team presets → Global settings → Team Watchdog.**

![The Team Watchdog switch in Global settings](../../images/guide/12-watchdog-setting.png) On by default; changes save immediately.

When off, the plugin registers no observer and the Host handles notifications exactly as it would without this plugin. Nothing else in the plugin changes.

The switch is stored as `watchdogEnabled`.

## Failure notices

When a member's turn fails, ends on its token limit, or is refused, the Watchdog classifies the failure and reports it to the captain with a recovery move already worked out.

Classification reads the failure's **machine facts** — its stable error code and HTTP status — not its prose. Nothing is inferred by a model.

| Class | Recognized by | Default move | Retryable |
| --- | --- | --- | --- |
| **resource-exhaustion** | `QUOTA`, `ACCOUNT_QUOTA`, HTTP 402 | Take over, but only on an independent route | No |
| **rate-limit** | `RATE_LIMIT`, HTTP 429 | Retry the same worker and route | Yes |
| **transient-upstream** | `SERVER`, `TRANSPORT`, `TIMEOUT`, `STREAM_CLOSED`, `MALFORMED_RESPONSE`, `EMPTY_RESPONSE`, `PI_AI_ERROR`, HTTP 408, any 5xx | Retry the same worker and route | Yes |
| **execution-budget** | `CONTEXT_WINDOW_EXCEEDED`, `MODEL_SWITCH_COMPACTION_FAILED` | Spawn a new worker with the handoff package | No |
| **configuration** | `AUTH`, `INVALID_CREDENTIAL`, `MISSING_CREDENTIAL`, `UNKNOWN_MODEL`, `MODEL_UNSUPPORTED`, `INVALID_CONFIG` and related codes; HTTP 401, 403, other 4xx | Stop and report the cause | No |
| **unknown** | Nothing above matched | Keep the diagnostics, decide from your own evidence | No |

Each notice carries the class, the fact that decided it, the advised move, and class-specific guidance. The guidance is written against the specific reflex the Watchdog exists to prevent:

> *transient-upstream* — This is the provider or transport, not the work. Keep the task delegated: retry a bounded number of times, then switch to a different provider or model route. **Do not take the task over because of one or two upstream errors.**

> *execution-budget* — The execution context cannot carry the task further. Spawn a new worker with the handoff package and keep the same `TASK_ID`; **do not ask the same agent to continue and do not absorb its code work yourself.**

The captain still decides. The Watchdog states a recommendation; it never reassigns, retries, or takes work.

## Recovery budget

A captain that gives up after the second error and does the work itself is only ever right when the errors are of a kind a retry cannot fix. So each **logical task** gets its own budget inside each failure class:

| Class | Attempts before the task is called blocked |
| --- | --- |
| transient-upstream | 3 — retry once, switch route once, then stop |
| rate-limit | 4 — spaced attempts are reasonable for a limit that may lift |
| resource-exhaustion | 2 — the first asks for an independent route; failing that, the account really is out |
| execution-budget | 2 — one replacement worker is the whole point; a second failure needs a human |
| configuration | 1 — a wrong key is not a retry problem at all |
| unknown | 2 — inspect the first time, stop and report if it happens again |

The first failure is not a retry: it is the event that decides the first move. A class whose first move is itself a recovery attempt still gets that attempt before the budget is spent; a class whose first move is already "stop" reaches its limit on the first failure. That is what makes the two behave differently through the same counter.

**Counts are per task, never global**, and every record is keyed by the Team root Session, so two Teams failing at once never share a budget. Records survive a worker replacement: the same task on a new worker continues the same count, because what is running out of attempts is the task, not the agent.

When the budget is spent the notice says so plainly and tells the captain to treat the task as blocked rather than try again.

## Idle-wait detection

A captain waits with `wait_agent`, which settles only when new input reaches its own next step. Every other fact about the team — a member finishing, a member going idle, a subagent ending its lifecycle — is invisible to that wait. A captain whose team has already stopped can therefore stay parked until its timeout expires, doing nothing.

The Watchdog turns those facts into the one thing the wait does observe: a steered next-step message. It reads the live member list and the Team task board, and reports **one** case, in this priority order:

| Case | Condition | What the captain is being asked |
| --- | --- | --- |
| **orphaned** | An in-progress task whose owner is no longer a live member (or never recorded one) | A task lost its executor. Most urgent, so it wins over every assignment question. |
| **redispatch** | A pending task the Host marks `ready` | Work can start now and nobody is doing it. |
| **blocked** | Pending work, but no task is `ready` | Nothing can start until a dependency resolves. Points at the dependency instead of asking for hand-out. |
| **collect** | Nothing running, nothing open | The team is genuinely finished and the captain owes the user a summary. |

The distinction between **redispatch** and **blocked** rests on the Host's own `ready` flag, which is true only for a pending task whose whole `blockedBy` set has completed. Reusing it is the difference between *nobody is working* and *nothing can be worked* — telling a captain to hand out blocked work would be wrong.

The judgement is deliberately conservative. "No member is running" is not the same claim as "the work is done", so every decision also reads the task board and only reports what it can state plainly. **When a fact cannot be read the Watchdog stays silent and logs**, because a wrong wake-up costs the captain a turn and a false claim about the team.

Each distinct state notifies once. The notice carries a fingerprint of the facts behind it, so the same situation does not repeat, and a genuinely new one does.

## What the Watchdog never does

- **No model calls.** Classification and the idle judgement are pure functions over recorded facts.
- **No actions.** It does not reassign tasks, spawn workers, retry, or write code. It reports; the captain decides.
- **No silent guesses.** An unreadable task board produces a log line, not a notification.
- **No global state.** Budgets are per task, keyed per Team root Session.

## Configuration

```yaml
watchdogEnabled: true   # Settings → Global settings → Team Watchdog
```

The setting is volatile: it lives in the profile's configuration document, is read on every decision, and takes effect without a restart.

## Related

- [Built-in Teams](../builtin-teams.md) — the captain and member roles the notices are addressed to
- [Advisor consultation](advisor.md) — the other Runtime-driven assistant, which also never acts
- [Troubleshooting](../reference/troubleshooting.md)
