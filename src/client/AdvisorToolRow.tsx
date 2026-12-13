/**
 * The transcript row for one `consult_advisor` call.
 *
 * A consultation is the one tool call in a Session whose whole point is that it
 * takes a while: the advisor runs on its own route, and the main Agent is
 * blocked until it answers. The generic tool row says nothing useful during that
 * wait, so this row states what is happening and how long it has been happening.
 *
 * Two states, matching the two the user actually experiences:
 *
 * - **Running.** A shimmering `咨询顾问 · <advisor>` line, with the elapsed time
 *   and the one-minute-plus hint the user needs to know the wait is bounded and
 *   can be interrupted. The clock is this component's own: the call-time
 *   presenter is a pure function of the arguments and cannot read a clock, and a
 *   replayed session log must not show a stale duration, so elapsed time is
 *   measured from this row's own mount.
 * - **Settled.** The same line with a tick or a warning, and the advice itself
 *   in an expandable body. The advice is Markdown and is rendered as such,
 *   because the advisor is asked to answer in a three-part structure and
 *   escaping it into one line would throw that structure away.
 *
 * Styling reuses the host's own tokens and the row geometry its Skill row uses,
 * so the card sits in the transcript like any first-party tool row.
 *
 * @module dsh-agent-team-presets/client/AdvisorToolRow
 */

import { useEffect, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  IconChevronDownOutlineRegular,
  IconInspectOutlineRegular,
  IconSparkleRegular,
  IconWarningTriangleOutlineRegular,
  MarkdownText,
  TextShimmer,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives'
import type { StartedToolCallViewProps, ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import css from './AdvisorToolRow.module.css'
import { NS } from './locales.ts'
import type { TeamPresetsLocaleKey } from './locales.ts'

/** The advisor's own answer, when the call carried one. */
interface ConsultValue {
  readonly status: string
  readonly advisor?: {
    readonly name?: string | undefined
    readonly model?: string | undefined
    readonly provider?: string | undefined
    readonly thinkingEffort?: string | undefined
  }
  readonly advice?: string
  readonly note?: string
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
  readonly durationMs?: number
}

/** Lifecycle derived solely from the durable call slice, so a replay matches. */
type RowState = 'running' | 'ok' | 'warning' | 'error' | 'stopped'

type Translate = (key: TeamPresetsLocaleKey) => string

/** Props of the registered row: the keyed toolview payload plus this plugin's locale seat. */
export type AdvisorToolRowProps = ToolCallViewProps & { readonly t: Translate }

/** How long past the start the row starts telling the reader it is slow. */
const SLOW_AFTER_MS = 15_000
/** The consultation's own ceiling, repeated in the hint so the wait is bounded. */
const LIMIT_SECONDS = 300

/** Whole seconds, never negative: a clock that moved backwards must not print `-3s`. */
export function secondsSince(startedAt: number, now: number): number {
  return Math.max(0, Math.round((now - startedAt) / 1000))
}

/** `38 秒` / `4 分 12 秒`, in the units a waiting reader thinks in. */
export function durationText(seconds: number, t: Translate): string {
  if (seconds < 60) return t('advisorRow.elapsedSeconds').replace('{seconds}', String(seconds))
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest === 0
    ? t('advisorRow.elapsedMinutes').replace('{minutes}', String(minutes))
    : t('advisorRow.elapsedMinutesSeconds')
      .replace('{minutes}', String(minutes))
      .replace('{seconds}', String(rest))
}

/** Parse the recorded arguments without trusting them: a streaming prefix is not JSON yet. */
function argsOf(block: { readonly argsRaw?: string; readonly call?: { readonly argsRaw?: string } | null }): Record<string, unknown> {
  const raw = block.call?.argsRaw ?? block.argsRaw ?? ''
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** The advisor the caller asked for, when it named one. */
function requestedAdvisor(block: { readonly argsRaw?: string; readonly call?: { readonly argsRaw?: string } | null }): string | undefined {
  const value = argsOf(block).advisor
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Flatten the durable result blocks the way the generic tool row does. */
function resultText(block: StartedToolCallViewProps['block']): string | null {
  if (!('kind' in block)) return null
  const parts: string[] = []
  for (const item of block.content) {
    parts.push(item.type === 'text' ? item.text : JSON.stringify(item, null, 2))
  }
  if (parts.length === 0 && block.error !== undefined) parts.push(`${block.error.name}: ${block.error.code}`)
  return parts.join('\n') || null
}

/**
 * Recover the consultation value from one settled call.
 *
 * The native executor does not persist a tool's `presentationMeta`, so the value
 * is read back out of the model-facing text: for a successful consultation that
 * text is the advice followed by a metadata line this plugin itself wrote, and
 * for a refusal it is the note followed by the same line. Reading it here keeps
 * the row working on both the native and the nested executor.
 * @param block - the settled call slice.
 * @returns the recovered value, or undefined when the text is not this tool's.
 */
/**
 * Read the `advisor:` fact back into its parts.
 *
 * The fact is `<name> (<provider>/<model>)` and, since the effort became worth
 * showing, `<name> (<provider>/<model> · <effort>)`. The effort is separated by
 * a middle dot rather than a slash because a model id may contain slashes.
 * @param name - the advisor's display name, already trimmed.
 * @param route - the text inside the parentheses.
 * @returns the identity fields the header needs.
 */
function parseAdvisorFact(name: string | undefined, route: string): {
  name?: string
  provider?: string
  model?: string
  thinkingEffort?: string
} {
  const [routePart, effortPart] = route.split('·')
  const effort = effortPart?.trim() ?? ''
  const segments = (routePart ?? '').split('/').map(segment => segment.trim()).filter(segment => segment !== '')
  const [provider, ...rest] = segments
  return {
    ...name === undefined || name === '' ? {} : { name },
    ...provider === undefined ? {} : { provider },
    ...rest.length === 0 ? {} : { model: rest.join('/') },
    ...effort === '' ? {} : { thinkingEffort: effort },
  }
}

function valueOf(block: StartedToolCallViewProps['block']): ConsultValue | undefined {
  const text = resultText(block)
  if (text === null) return undefined
  const marker = text.lastIndexOf('\n\nstatus: ')
  if (marker === -1) return undefined
  const facts = text.slice(marker + 2)
  const status = /^status: (\S+)/.exec(facts)?.[1]
  if (status === undefined) return undefined
  const advisor = /advisor: ([^(]+)\(([^)]+)\)/.exec(facts)
  const usage = /tokens: (\d+) in \/ (\d+) out/.exec(facts)
  return {
    status,
    advice: text.slice(0, marker),
    ...advisor === null ? {} : { advisor: parseAdvisorFact(advisor[1]?.trim(), advisor[2] ?? '') },
    ...usage === null ? {} : {
      usage: { inputTokens: Number(usage[1]), outputTokens: Number(usage[2]) },
    },
  }
}

/** Whether a status means the reader got advice worth expanding. */
function hasAdvice(value: ConsultValue | undefined): boolean {
  return value !== undefined && value.advice !== undefined && value.advice.trim() !== ''
    && value.status !== 'disabled' && value.status !== 'unavailable' && value.status !== 'rejected'
}

/** One advisor route, as the advice header shows it. */
export interface AdvisorRoute {
  readonly provider: string
  readonly model: string
  readonly effort?: string
}

/**
 * Read the advisor's route from the consultation identity.
 *
 * The structured fields are authoritative: the Host reports provider, model,
 * and effort separately, and a model id may itself contain slashes
 * (`codex/gpt-6.2-sol`), so splitting a joined string would have to guess where
 * the model ends. The joined `provider/model` form is still read as a fallback
 * for a record written before the effort was reported separately.
 * @param advisor - the identity from the consultation value.
 * @returns the route to display; absent when nothing identifies a model.
 */
export function routeParts(advisor: {
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly thinkingEffort?: string | undefined
} | undefined): AdvisorRoute | undefined {
  if (advisor === undefined) return undefined
  const provider = advisor.provider?.trim() ?? ''
  const model = advisor.model?.trim() ?? ''
  if (provider !== '' && model !== '') {
    const effort = advisor.thinkingEffort?.trim() ?? ''
    return { provider, model, ...effort === '' ? {} : { effort } }
  }
  // Legacy fallback: one joined `provider/model` string, no separate effort.
  const joined = model !== '' ? model : provider
  const segments = joined.split('/').map(segment => segment.trim()).filter(segment => segment !== '')
  if (segments.length < 2) return undefined
  const [head, ...rest] = segments
  if (head === undefined) return undefined
  return { provider: head, model: rest.join('/') }
}

/** The lifecycle of one settled call, from the durable slice and the recovered value. */
function rowState(block: StartedToolCallViewProps['block'], value: ConsultValue | undefined): RowState {
  if (!('kind' in block)) return 'running'
  if (block.error?.code === 'interrupted') return 'stopped'
  if (block.isError) return 'error'
  if (value === undefined) return 'ok'
  switch (value.status) {
    case 'ok': return 'ok'
    case 'no-concerns': return 'ok'
    case 'truncated': return 'warning'
    case 'timed-out': return 'warning'
    case 'cancelled': return 'stopped'
    case 'context-overflow': return 'warning'
    default: return 'warning'
  }
}

/** The outcome word shown after the advisor name once the call has settled. */
function outcomeLabel(value: ConsultValue | undefined, t: Translate): string | null {
  if (value === undefined) return null
  switch (value.status) {
    case 'ok': return null
    case 'no-concerns': return t('advisorRow.noConcerns')
    case 'truncated': return t('advisorRow.truncated')
    case 'timed-out': return t('advisorRow.timedOut')
    case 'cancelled': return t('advisorRow.cancelled')
    case 'context-overflow': return t('advisorRow.contextOverflow')
    case 'unavailable': return t('advisorRow.unavailable')
    case 'disabled': return t('advisorRow.disabled')
    case 'rejected': return t('advisorRow.rejected')
    default: return value.status
  }
}

/** Leading slot: a tick when the advice is in, a warning when it is not, a chevron when open. */
function leadingFor(open: boolean, expandable: boolean, state: RowState): ReactNode {
  if (open) return <IconChevronDownOutlineRegular className={css.chevron} />
  const icon = state === 'warning' || state === 'error' || state === 'stopped'
    ? <IconWarningTriangleOutlineRegular size={14} />
    : <IconSparkleRegular size={14} />
  if (!expandable) return icon
  return (
    <>
      <span className={css.iconIdle}>{icon}</span>
      <IconChevronDownOutlineRegular className={`${css.chevron} ${css.chevronHover}`} />
    </>
  )
}

/**
 * Render one `consult_advisor` call.
 * @param props - keyed toolview payload plus this plugin's locale seat.
 * @returns the pending or settled advisor row.
 */
export function AdvisorToolRow(props: AdvisorToolRowProps) {
  return props.phase === 'preparing' ? <PendingRow t={props.t} /> : <SettledRow {...props} />
}

/**
 * Seconds this row has been mounted, re-read once a second.
 *
 * A duration is a fact about *now*, so it cannot come from the call: the
 * arguments carry no clock, and a replayed session must show the wait it
 * actually had rather than one recomputed from a stored timestamp a reader
 * would misread as still running. Every waiting state measures from its own
 * mount for that reason.
 * @returns whole seconds since the row appeared, never negative.
 */
function useElapsedSeconds(): number {
  const [startedAt] = useState(() => Date.now())
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [])
  return secondsSince(startedAt, now)
}

/**
 * The waiting state: what is happening, for how long, and that it can be stopped.
 *
 * The elapsed time is measured here rather than derived from the call, because a
 * duration is a fact about *now*: the arguments have no clock, and a replayed
 * session must show the wait it actually had, not one recomputed from a stored
 * timestamp that a reader would misread as still running.
 */
function PendingRow({ t }: { readonly t: Translate }) {
  const seconds = useElapsedSeconds()
  const slow = seconds * 1000 >= SLOW_AFTER_MS
  return (
    <div className={css.card} data-tool="consult_advisor" data-state="preparing">
      <div className={css.row}>
        <span className={css.leading}><IconSparkleRegular size={14} /></span>
        <span className={css.visuallyHidden}>{t('advisorRow.preparing')}</span>
        <TextShimmer active className={css.title}>{t('advisorRow.title')}</TextShimmer>
        <span className={css.separator} data-shimmer-decoration aria-hidden />
        <span className={css.summary}>
          {slow
            ? t('advisorRow.waitingSlow')
              .replace('{elapsed}', durationText(seconds, t))
              .replace('{limit}', String(LIMIT_SECONDS / 60))
            : durationText(seconds, t)}
        </span>
      </div>
    </div>
  )
}

/** The settled state: the outcome line, plus the advice in a disclosure. */
function SettledRow({ block, inspect, t }: Exclude<AdvisorToolRowProps, { phase: 'preparing' }>) {
  const value = valueOf(block)
  const state = rowState(block, value)
  const [expanded, setExpanded] = useState(false)
  const advice = hasAdvice(value) ? value?.advice?.trim() ?? null : null
  const fallback = advice === null ? resultText(block) : null
  const body = advice ?? fallback
  const expandable = body !== null && body !== ''
  const open = expanded && expandable
  const running = state === 'running'
  const elapsed = useElapsedSeconds()
  const advisorName = value?.advisor?.name ?? requestedAdvisor(block) ?? t('advisorRow.advisorFallback')
  // The route is a property of the answer, so it belongs on the advice header
  // rather than in the collapsed summary: it explains which model produced the
  // advice the reader is looking at.
  const route = routeParts(value?.advisor)
  const outcome = outcomeLabel(value, t)
  // While the call is in flight the summary is the wait itself: `start` means
  // the arguments are known and the advisor is working, which can take minutes
  // and is the whole reason this row exists.
  const summary = running
    ? (elapsed * 1000 >= SLOW_AFTER_MS
        ? t('advisorRow.waitingSlow')
          .replace('{elapsed}', durationText(elapsed, t))
          .replace('{limit}', String(LIMIT_SECONDS / 60))
        : durationText(elapsed, t))
    : outcome ?? advisorName
  const toggleExpand = (): void => { setExpanded(current => !current) }
  const toggleFromKeyboard = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!expandable || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    toggleExpand()
  }
  const disclosureProps = expandable
    ? {
        role: 'button' as const,
        tabIndex: 0,
        'aria-expanded': open,
        onClick: toggleExpand,
        onKeyDown: toggleFromKeyboard,
      }
    : {}
  return (
    <div className={css.card} data-tool="consult_advisor" data-state={state}>
      <div className={css.row} data-expandable={expandable || undefined} {...disclosureProps}>
        <span className={css.leading}>{leadingFor(open, expandable, state)}</span>
        {running ? <span className={css.visuallyHidden}>{t('advisorRow.running')}</span> : null}
        {state === 'error' ? <span className={css.visuallyHidden}>{t('advisorRow.failed')}</span> : null}
        <TextShimmer active={running}>
          <span className={css.title}>{t('advisorRow.title')}</span>
        </TextShimmer>
        <span className={css.separator} aria-hidden />
        <span className={`${css.summary}${state === 'warning' || state === 'error' || state === 'stopped' ? ` ${css.warnSummary}` : ''}`}>
          {summary}
        </span>
      </div>
      {open ? (
        <div className={css.bodyWrap}>
          <section className={css.adviceCard} aria-label={t('advisorRow.advice')}>
            <div className={css.adviceHeader}>
              <span className={css.adviceHeaderTitle}>{t('advisorRow.advice')}</span>
              {route !== undefined ? (
                <span className={css.routeBadge} title={value?.advisor?.model}>
                  <span className={css.routeProvider}>{route.provider}</span>
                  <span className={css.routeModel}>{route.model}</span>
                  {route.effort === undefined ? null : (
                    <span className={css.routeEffort}>{route.effort}</span>
                  )}
                </span>
              ) : null}
            </div>
            <div className={css.adviceBody}>
              <MarkdownText text={body ?? ''} labels={markdownLabels(t)} />
            </div>
          </section>
          {inspect !== undefined ? (
            <button type="button" className={css.inspectButton} onClick={inspect}>
              <IconInspectOutlineRegular />
              {t('advisorRow.inspect')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The label bundle `MarkdownText` requires.
 *
 * The advisor answers in prose with fenced snippets, so the code blocks it
 * produces need the copy affordance and the footnote marker needs a word; both
 * come from this plugin's own dictionary rather than a host namespace this row
 * does not own.
 * @param t - this plugin's translate function.
 * @returns the markdown labels for the advice body.
 */
function markdownLabels(t: Translate): MarkdownLabels {
  return {
    code: {
      copyLabel: t('advisorRow.copyCode'),
      copiedLabel: t('advisorRow.copiedCode'),
      toolbarLabels: {
        codeLabel: t('advisorRow.codeBlock'),
        wrapLabel: t('advisorRow.wrapCode'),
        unwrapLabel: t('advisorRow.unwrapCode'),
      },
    },
    footnotes: t('advisorRow.footnotes'),
  }
}

/** The slot key this row claims; a typo here would silently never render. */
export const ADVISOR_TOOLVIEW_KEY = 'consult_advisor'

/** The locale namespace the row's strings live in. */
export const ADVISOR_TOOLVIEW_LOCALE = NS
