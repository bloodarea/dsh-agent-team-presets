/** Current-session Advisory gate. Model routes live on the plugin settings page. */

import { useState } from 'react'
import { Button, IconInfoOutlineRegular, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the model menu's slot declaration and the session seat.
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { TeamPresetsInjected } from './team-presets-controller.ts'
import type { NS } from './locales.ts'
import css from './AdvisoryModeToggle.module.css'

/** The Session gate this row reads and writes. */
export interface AdvisoryModeToggleInjected {
  /** Switch consultation for this Session; return failure text or null on success. */
  requestAdvisoryEnabled: (enabled: boolean) => Promise<string | null>
}

/** Full props of the model-menu Advisory switch. */
export type AdvisoryModeToggleProps = PropsRuntime<'conversation.input.model.options'>
  & PropsLocale<typeof NS> & InjectFace<TeamPresetsInjected> & AdvisoryModeToggleInjected

/**
 * Render the per-Session gate.
 *
 * This is the runtime switch for one Session, not a configuration surface: the
 * advisor's route and the deployment-wide gate belong to the plugin settings
 * page, and duplicating either here would let the two disagree. The switch is
 * therefore the only control, and it is disabled while the deployment gate is
 * off — a Session cannot widen what the deployment closed.
 */
export function AdvisoryModeToggle(props: AdvisoryModeToggleProps) {
  const { locked, dismiss, reportFailure, requestAdvisoryEnabled, t } = props
  const sessionId = String(props.sessionId)
  const state = props.useTeamPresets(snapshot => snapshot)
  const enabled = state.advisorySessions.includes(sessionId)
  const [pending, setPending] = useState(false)
  const [gateFailure, setGateFailure] = useState<string | null>(null)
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
    <div className={css.panel}>
      <div className={css.row}>
        <span className={css.label}>
          <span>{t('advisoryLabel')}</span>
          <Tooltip label={t('advisoryDescription')} side="top" delayMs={300} maxWidth={300} portal openOnClick>
            <Button variant="ghost" size="sm" className={css.infoButton} aria-label={t('advisoryInfoLabel')}>
              <IconInfoOutlineRegular size={11} aria-hidden="true" />
            </Button>
          </Tooltip>
        </span>
        <Switch
          className={css.toggle}
          checked={enabled}
          disabled={gateDisabled}
          label={t('advisoryLabel')}
          onChange={next => { dismiss(); change(next) }}
        />
      </div>
      {gateFailure !== null ? <p className={css.failure} role="alert">{gateFailure}</p> : null}
    </div>
  )
}
