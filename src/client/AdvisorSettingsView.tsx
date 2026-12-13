/**
 * Advisor settings: a deployment gate, fixed plugin-owned kinds, and one mode.
 *
 * Each kind gets its own route — provider, model, thinking effort — because a
 * future deployment may run two advisors on different model resources, and the
 * page should not have to be redesigned when that happens. Phase one ships one
 * kind, so the route block appears once.
 *
 * These writes are independent of the staged Team draft. The Host-confirmed
 * props remain the authority, including while a write is pending or refused.
 */

import { useEffect, useId } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { ADVISOR_KINDS } from '../advisor/kinds.ts'
import type { AdvisorEntry, AdvisorMode } from '../types.ts'
import type { AdvisorWriteState, ProviderChoice } from './team-presets-controller.ts'
import type { TeamPresetsLocaleKey } from './locales.ts'
import { FieldPicker } from './FieldPicker.tsx'
import type { PickerChoice } from './FieldPicker.tsx'
import css from './AdvisorSettingsView.module.css'

/** The two mutually exclusive ways consultation joins the work. */
const MODE_COPY: readonly {
  readonly id: AdvisorMode
  readonly label: TeamPresetsLocaleKey
  readonly hint: TeamPresetsLocaleKey
}[] = [
  { id: 'tool', label: 'advisorModeTool', hint: 'advisorModeToolHint' },
  { id: 'proactive', label: 'advisorModeProactive', hint: 'advisorModeProactiveHint' },
]

/**
 * Keep an unavailable stored route visible instead of presenting it as unset.
 *
 * A provider or model that the catalogue no longer lists — because credentials
 * changed, or the deployment moved — must still show as the stored value, or the
 * user cannot tell "nothing chosen" from "chosen but unavailable".
 * @param options - the choices the catalogue offers.
 * @param value - the stored value.
 * @returns the choices, with the stored value appended when it is missing.
 */
function withStoredChoice(options: readonly PickerChoice[], value: string): readonly PickerChoice[] {
  return value && !options.some(option => option.id === value)
    ? [...options, { id: value, label: value }]
    : options
}

/** Stored configuration and the writes this page offers. */
export interface AdvisorSettingsViewProps {
  readonly advisors: Readonly<Record<string, AdvisorEntry>>
  readonly advisorsSupported: boolean
  readonly mode: AdvisorMode
  readonly providers: readonly ProviderChoice[]
  readonly catalogue: 'idle' | 'loading' | 'ready' | 'error'
  readonly cataloguePartial: boolean
  readonly write: AdvisorWriteState
  readonly pending: string | undefined
  readonly settingWrite: AdvisorWriteState
  readonly settingPending: string | undefined
  readonly disabled: boolean
  readonly loadCatalogue: () => void
  readonly t: (key: TeamPresetsLocaleKey, params?: Record<string, string>) => string
  readonly onEntry: (kind: string, patch: Partial<AdvisorEntry>) => void
  readonly onMode: (mode: AdvisorMode) => void
}

/** Render only controls for user-owned settings, never kind definitions. */
export function AdvisorSettingsView(props: AdvisorSettingsViewProps) {
  const { t } = props
  const id = useId()
  const busy = props.write === 'saving' || props.settingWrite === 'saving'
    || props.pending !== undefined || props.settingPending !== undefined
  const locked = props.disabled || busy
  const catalogueReady = props.catalogue === 'ready'
  // The route and the switch are independent: a route is configuration, the
  // switch only says whether consultation runs. Locking the pickers behind the
  // switch forced the order "turn it on, then discover you must choose a
  // model", and left the page unusable while a deployment ships no default.
  // Only real unavailability locks a route here — the document, a pending
  // write, or a catalogue that has not loaded.
  const routeLocked = locked || !catalogueReady
  const status = props.disabled ? t('readOnly')
    : props.settingWrite === 'failed' || props.write === 'failed' ? t('advisorSaveFailed')
    : busy ? t('saving')
    : props.settingWrite === 'saved' || props.write === 'saved' ? t('advisorSaved')
    : ''

  useEffect(() => {
    if (props.catalogue === 'idle') props.loadCatalogue()
  }, [props.catalogue, props.loadCatalogue])

  return (
    <div className={css.page}>
      <h2 className={css.title}>{t('tabAdvisors')}</h2>
      {!props.advisorsSupported ? (
        <p className={css.empty} role="status">{t('advisorUnavailable')}</p>
      ) : (
        <>
          {ADVISOR_KINDS.map((spec) => {
            const entry = props.advisors[spec.kind]
            const enabled = entry?.enabled ?? false
            const providerId = entry?.provider ?? ''
            const modelId = entry?.model ?? ''
            const effortId = entry?.thinkingEffort ?? ''
            const provider = props.providers.find(choice => choice.id === providerId)
            const model = provider?.models.find(choice => choice.id === modelId)
            const entryLocked = locked
            return (
              <section key={spec.kind} className={css.card} aria-labelledby={`${id}-${spec.kind}-title`}>
                <div className={css.cardHead}>
                  <div className={css.rowMain}>
                    <h3 id={`${id}-${spec.kind}-title`} className={css.cardTitle}>{spec.label}</h3>
                    <span className={css.hint}>{spec.description}</span>
                  </div>
                  <Switch
                    checked={enabled}
                    disabled={entryLocked}
                    label={`${t('advisorEnabled')}: ${spec.label}`}
                    onChange={next => { props.onEntry(spec.kind, { enabled: next }) }}
                  />
                </div>
                <div className={css.fields} role="group" aria-label={spec.label}>
                  <FieldPicker
                    label={t('provider')}
                    value={providerId}
                    options={withStoredChoice([
                      { id: '', label: t('advisorRouteUnset') },
                      ...props.providers.map(choice => ({ id: choice.id, label: choice.name })),
                    ], providerId)}
                    disabled={routeLocked}
                    onChange={provider => {
                      props.onEntry(spec.kind, { provider, model: '', thinkingEffort: '' })
                    }}
                  />
                  <FieldPicker
                    label={t('model')}
                    value={modelId}
                    options={withStoredChoice([
                      { id: '', label: t('advisorRouteUnset') },
                      ...(provider?.models ?? []).map(choice => ({ id: choice.id, label: choice.name })),
                    ], modelId)}
                    // A model belongs to a provider, so this one still waits for
                    // the provider above it — that is a data dependency, not the
                    // switch.
                    disabled={routeLocked || provider === undefined}
                    onChange={model => { props.onEntry(spec.kind, { model, thinkingEffort: '' }) }}
                  />
                  <FieldPicker
                    label={t('effort')}
                    value={effortId}
                    options={withStoredChoice([
                      { id: '', label: t('effortDefault') },
                      ...(model?.efforts ?? []).map(choice => ({ id: choice.id, label: choice.name })),
                    ], effortId)}
                    disabled={routeLocked || model === undefined || model.efforts.length === 0}
                    onChange={thinkingEffort => { props.onEntry(spec.kind, { thinkingEffort }) }}
                  />
                </div>
                {props.catalogue === 'error' ? <p className={css.failure} role="alert">{t('modelsFailed')}</p> : null}
                {props.cataloguePartial ? <p className={css.hint} role="status">{t('modelsPartial')}</p> : null}
              </section>
            )
          })}

          <section className={css.card} aria-labelledby={`${id}-mode-title`}>
            <h3 id={`${id}-mode-title`} className={css.cardTitle}>{t('advisorModeTitle')}</h3>
            <p id={`${id}-mode-hint`} className={css.hint}>{t('advisorModeHint')}</p>
            <div className={css.modeList} role="radiogroup" aria-labelledby={`${id}-mode-title`} aria-describedby={`${id}-mode-hint`}>
              {MODE_COPY.map(choice => (
                <label key={choice.id} className={css.mode} data-selected={props.mode === choice.id}>
                  <input
                    type="radio"
                    name={`${id}-advisor-mode`}
                    value={choice.id}
                    checked={props.mode === choice.id}
                    disabled={locked}
                    aria-describedby={`${id}-mode-${choice.id}-hint`}
                    onChange={() => { props.onMode(choice.id) }}
                  />
                  <span className={css.modeText}>
                    <span className={css.rowName}>{t(choice.label)}</span>
                    <span id={`${id}-mode-${choice.id}-hint`} className={css.hint}>{t(choice.hint)}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>
          <div className={css.status} role="status">{status}</div>
        </>
      )}
    </div>
  )
}
