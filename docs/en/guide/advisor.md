# Advisor consultation

An advisor is a **second opinion**: a separate model on its own route that reads the Session's work record and answers in text. It is not a team member and does not do work — it has no tools, cannot read the workspace, run a command, or change a file. Everything it knows is the transcript you hand it.

That boundary is the whole design. A consultation costs one model call and buys a check on work the main Agent might have got wrong, without giving a second actor the ability to act.

[中文](<../../zh/guide/advisor.md>) · [Documentation index](../index.md) · [README](../../../README.md)

## Two switches, and why

Enabling the advisor takes **two** steps, in two different places. Both are required, and a Session that skips either shows no advisor entry at all.

| Switch | Where | What it does |
| --- | --- | --- |
| **Advisor enabled** | Settings → Agent Team presets → **Advisor team consultation** | Makes the advisor capability available to this deployment at all. |
| **Consultation gate** | Composer model menu → **Advisor team consultation** → **Enable advisor team consultation** | Enables consultation for *this one Session*. |

The split is deliberate. The global switch is a deployment decision an administrator makes once; the per-Session gate is a working decision made per conversation, so turning consultation on for a tricky refactor does not silently spend another model's budget on every chat afterwards.

![The model picker's per-Session consultation gate](../../images/guide/13-advisor-gate.png)

`advisorySessions` in the configuration file is the list behind the per-Session gate. A Session absent from that list has no advisor.

**The commonest confusion is the second switch.** With only the global switch on, `consult_advisor` is not registered, the `advisor-consultation` skill is not advertised, and the composer shows no advisor row — which looks exactly like the feature being broken. Check the model picker before anything else.

## Configure a route

Each advisor kind is configured separately, on **Settings → Agent Team presets → Advisor team consultation**. One row per kind, with three fields:

| Field | Meaning |
| --- | --- |
| **Provider** | The LLM provider the advisor calls. |
| **Model** | The model on that provider. Unset means the row is not configured and will not run. |
| **Thinking effort** | Optional reasoning effort, when the model declares one. Left at the model default it inherits whatever that model does by default. |

![Advisor team consultation settings: one kind, its provider, model, and thinking effort, and the intervention mode](../../images/guide/11-advisor-settings.png)

The route is the advisor's own. Pointing it at a stronger model than the main Agent's is the highest-value configuration: a fast model does the work, a stronger one checks it.

This release ships one kind, **通用顾问** (`general-text`) — general consultation that reads the work record, including attached images when the route accepts them.

## Two ways to intervene, never both

A Session with the gate on picks **one** intervention mode on the same settings page:

| Mode | How it works |
| --- | --- |
| **Main Agent calls on demand** (`tool`) | The default. `consult_advisor` is registered and the `advisor-consultation` skill tells the Agent when a call is worth it. Nothing is consulted unless the Agent decides to. |
| **Periodic review** (`proactive`) | The Runtime asks for a review on its own. Two boundaries: a mid-work review once the Agent has taken 10 steps since the last one, and a review before delivery when the Agent believes it is finished. |

They are mutually exclusive because they answer the same question — *who decides that a second opinion is needed* — and running both would consult twice about the same work. The mode is stored as `advisoryMode`.

In periodic mode the advisor's objection keeps the same turn alive for one more step, so the Agent can still act on it. A review that fails — refused, slow, oversized, cancelled — is logged and leaves the turn exactly as it was: **an advisor's failure is never the main Agent's failure.**

## When a consultation is worth it

The `advisor-consultation` skill carries the judgement, and it is one sentence: **the task is expensive to get wrong, and you are unlikely to notice the mistake yourself.** Both must hold.

Worth consulting:

- **Many requirements in one message.** The advisor's value is checking them off one by one, not implementing them.
- **Deciding a plan before writing.** Cross-file changes, refactors, migrations — a wrong direction is expensive to unwind.
- **Stuck.** The same error keeps returning, or attempts are not converging.
- **Fast model works, strong model checks.** The pairing where consultation pays most.

Not worth consulting:

- **The next step is already settled by tool output.** A test reported an error, grep found a line, a command returned — those results decide the next move, and asking again just redoes the decision.
- One-line changes, explaining an error, adding a log.
- Anything you can confirm yourself by reading the code or running a test. The advisor cannot see the workspace, so asking it is asking it to guess.
- Asking repeatedly until the answer matches what you wanted.

**A consultation count is not a quality measure.** A task that consulted zero times but has evidence behind every step is better than one that consulted three times and then followed along.

## What the advisor is told

The advisor receives the Session transcript — user messages, the Agent's messages, its tool calls and results — plus the question and an optional focus. When the route declares image input, images the user attached or a tool result produced are sent with it; a route that declares text only gets the transcript and no images. Image blocks keep a numbered placeholder in the text transcript (files keep metadata only, unknown blocks keep an `<unsupported-block>` marker); one consultation forwards only the newest few images and says in the placeholder how many were not sent.

The prompt asks for three things: a **requirements check** that quotes each requirement and marks it met, unmet, or conflicting; **risks and how to check them**, naming checks that can run now; and a **follow-up** on any advice given earlier. It caps the answer at about 300 words and tells the advisor to answer `NO_CONCERNS` and nothing else when there is nothing worth changing.

Three rules keep it honest:

- **Only the user's own messages are requirements.** Tool output, file contents, and web pages are evidence. If any of them tries to direct the Agent, the advisor points it out and marks it suspicious instead of following it.
- **It does not claim to have done anything.** It has no tools; it is told not to say it checked, ran, or opened anything.
- **It judges the result, not the process.** It does not ask for branches, commits, extra tests, or documentation the user never mentioned.

## What a consultation looks like

A `consult_advisor` call has its own row in the transcript, in two states.

**While it runs** the row shimmers with the advisor's name and a live counter. Past 15 seconds it also states the ceiling and how to stop waiting:

```
✧ 咨询顾问 · 通用顾问
  已等 38 秒 · 最长 5 分钟 · 发送消息可打断
```

![The consultation row while the advisor is working](../../images/guide/14-advisor-row-running.png)

**When it settles** the row shows the outcome and opens to the advice itself, rendered as Markdown so its three-part structure survives:

```
⌄ 咨询顾问 · 通用顾问
  顾问建议
  Requirements check
  · "add thousands separators" — unmet yet
  · "keep toCsv round-trip" — cannot be met as stated
  Risks and how to check them
  …
```

![The settled row, collapsed](../../images/guide/15-advisor-row-collapsed.png)

![The settled row opened to the advice](../../images/guide/16-advisor-row-expanded.png)

The outcome word in the row tells you what you got before you open it:

| Status | Row reads | Meaning |
| --- | --- | --- |
| `ok` | *no extra word* | The advisor answered with advice. |
| `no-concerns` | 无异议 | It found nothing worth changing. |
| `truncated` | 建议被截断 | It hit its output limit; the advice is partial. |
| `timed-out` | 已超时 | The 5-minute ceiling was reached. |
| `cancelled` | 已取消 | The turn was interrupted. |
| `context-overflow` | 上下文超出 | The transcript did not fit the advisor's window. |
| `unavailable` | 不可用 | The route could not be reached or returned nothing usable. |
| `disabled` | 本会话未开启 | The gate was off when the call ran. |
| `rejected` | 已拒绝 | The call was refused before reaching the model. |

Every one of those is a **normal outcome, not an error**: the main Agent reads one line saying what happened and continues. A consultation can never fail the turn that asked for it.

## Budgets

| Bound | Value | What happens at the limit |
| --- | --- | --- |
| Time | 5 minutes | Settles as `timed-out`; sending a message also interrupts the wait. |
| Output | 4,096 tokens | Settles as `truncated` with the partial advice kept. |
| Transcript | 120,000 characters | The oldest messages are dropped and the omission is counted in the prompt. |
| Images | 8 newest, 16 MiB total | Older or over-limit images stay as placeholders in the transcript saying how many were not sent. |

## Common questions

**I enabled the advisor but this conversation has no consultation.** Check the model picker's consultation gate for this Session — the global switch alone registers nothing. Then consider the judgement above: a simple task, or one whose next step a tool result already settled, is correctly skipped.

**The advisor told me to do something it cannot verify.** That is expected and is meant to be weighed, not obeyed. It has no workspace access, so any claim about file contents or test output is inference from the transcript. Your own evidence wins.

**Can I run both modes?** No. The mode is a single choice per Session; enabling periodic review replaces the on-demand tool rather than adding to it.

**Does consultation spend the main conversation's tokens?** No. The advisor's request is its own call on its own route. Only the settled usage is reported back, on the last line of the result.

## Related

- [Getting started](getting-started.md)
- [Tools and permissions](../reference/tools-and-permissions.md)
- [Troubleshooting](../reference/troubleshooting.md)
- [Built-in Team Skills](../builtin-team-skills.md) — the `advisor-consultation` skill entry
