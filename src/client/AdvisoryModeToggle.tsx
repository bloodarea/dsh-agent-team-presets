/**
 * Current-session Advisory gate, as the model menu's summary row plus its pane.
 *
 * The menu is two-level since DSH 0.3: `conversation.input.model.options` holds
 * navigable rows and each row with settings opens a `conversation.input.model.pane`.
 * A bare switch in the options list would be the one control in that menu that
 * does not behave like a row, so this mirrors the official Agent-teamwork entry:
 * a summary row showing the current state and a chevron, and a pane holding the
 * switch plus its explanation.
 */

import { useState } from 'react'
import { IconChevronRightOutlineRegular, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the model menu's slot declarations and the session seat.
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { TeamPresetsInjected } from './team-presets-controller.ts'
import type { NS } from './locales.ts'
import css from './AdvisoryModeToggle.module.css'

/** Registration key of this pane, also the summary row's `data-model-menu-pane`. */
export const ADVISORY_PANE_KEY = 'agent-team-presets-advisory'

/** The Session gate this pane reads and writes. */
export interface AdvisoryModeToggleInjected {
  /** Switch consultation for this Session; return failure text or null on success. */
  requestAdvisoryEnabled: (enabled: boolean) => Promise<string | null>
}

/** Full props of the model-menu Advisory summary row. */
export type AdvisoryModeToggleProps = PropsRuntime<'conversation.input.model.options'>
  & PropsLocale<typeof NS> & InjectFace<TeamPresetsInjected> & AdvisoryModeToggleInjected

/** Full props of the model-menu Advisory pane. */
export type AdvisoryModePaneProps = PropsRuntime<'conversation.input.model.pane'>
  & PropsLocale<typeof NS> & InjectFace<TeamPresetsInjected> & AdvisoryModeToggleInjected

/**
 * Whether this Session may see the row at all.
 *
 * The advisor is a root-Session feature: a subagent has no menu of its own to
 * consult from, and the official Team rows hide themselves on the same
 * condition, so both lists stay consistent about which Sessions have the entry.
 * @param props - the menu props, for the addressed and listed child projections.
 * @returns true when this Session is a root Session.
 */
function useRootSession(props: AdvisoryModeToggleProps | AdvisoryModePaneProps): boolean {
  // Both hooks run on every render, before any early return in the caller: a
  // conditional hook order would change the hook count when a Session turns out
  // to be a child, which React rejects.
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
  const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
  return !addressedChild && !listedChild
}

/**
 * Render the state of this Session's Advisory gate and open its pane.
 *
 * The row is the only control in the root menu: it never changes the gate
 * itself, which keeps a single place (the pane) where the switch lives and
 * where the explanation is visible next to it.
 * @param props - Session state, menu navigation, and locale.
 * @returns the summary row, or null on a child Session.
 */
export function AdvisoryModeToggle(props: AdvisoryModeToggleProps) {
  const { locked, openPane, t } = props
  const sessionId = String(props.sessionId)
  const root = useRootSession(props)
  const state = props.useTeamPresets(snapshot => snapshot)
  if (!root) return null
  const enabled = state.advisorySessions.includes(sessionId)
  // An unsupported deployment keeps the row, disabled: hiding it would make a
  // feature the reader has seen disappear without explanation, and the official
  // Agent-teamwork row dims itself in the same situation rather than vanishing.
  const unavailable = locked || state.status !== 'ready' || !state.advisorsSupported
  return (
    <button
      type="button"
      role="menuitem"
      className={css.summary}
      data-model-menu-pane={ADVISORY_PANE_KEY}
      disabled={unavailable}
      onClick={() => { openPane({ key: ADVISORY_PANE_KEY, title: t('advisoryEnableLabel') }) }}
    >
      <span className={css.summaryLabel}>{t('advisoryLabel')}</span>
      <span className={css.state}>{t(enabled ? 'advisoryOn' : 'advisoryOff')}</span>
      <IconChevronRightOutlineRegular className={css.chevron} aria-hidden="true" />
    </button>
  )
}

/**
 * Render the per-Session gate switch and its explanation.
 *
 * This is the runtime switch for one Session, not a configuration surface: the
 * advisor's route and the deployment-wide gate belong to the plugin settings
 * page, and duplicating either here would let the two disagree. The switch is
 * therefore the only control, and it is disabled while the deployment gate is
 * off — a Session cannot widen what the deployment closed.
 * @param props - Session state, the gate writer, and locale.
 * @returns the pane content, or null on a child Session.
 */
export function AdvisoryModePane(props: AdvisoryModePaneProps) {
  const { locked, reportFailure, requestAdvisoryEnabled, t } = props
  const sessionId = String(props.sessionId)
  const root = useRootSession(props)
  const state = props.useTeamPresets(snapshot => snapshot)
  const enabled = state.advisorySessions.includes(sessionId)
  const [pending, setPending] = useState(false)
  const [gateFailure, setGateFailure] = useState<string | null>(null)
  if (!root) return null
  const busy = pending || state.advisoryWrite === 'saving' || state.advisoryPending === sessionId
  const gateDisabled = locked || state.status !== 'ready' || !state.writable
    || !state.advisorsSupported || busy || state.saving

  const change = (next: boolean): void => {
    if (gateDisabled) return
    setPending(true)
    setGateFailure(null)
    void requestAdvisoryEnabled(next).then((failure) => {
      if (failure !== null) { setGateFailure(failure); reportFailure(failure) }
    }, (error: unknown) => {
      const failure = t('advisoryFailed', { message: error instanceof Error ? error.message : String(error) })
      setGateFailure(failure)
      reportFailure(failure)
    }).finally(() => { setPending(false) })
  }

  return (
    <div className={css.pane}>
      <div className={css.row}>
        <span className={css.label}>{t('advisoryEnableLabel')}</span>
        <Switch
          className={css.toggle}
          checked={enabled}
          disabled={gateDisabled}
          label={t('advisoryEnableLabel')}
          onChange={change}
          autoFocus
        />
      </div>
      <p className={css.description}>{t('advisoryDescription')}</p>
      {gateFailure !== null ? <p className={css.failure} role="alert">{gateFailure}</p> : null}
    </div>
  )
}
