import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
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
import { useEffect, useId } from 'react';
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import { ADVISOR_KINDS } from "../advisor/kinds.js";
import { FieldPicker } from "./FieldPicker.js";
import css from './AdvisorSettingsView.module.css';
/** The two mutually exclusive ways consultation joins the work. */
const MODE_COPY = [
    { id: 'tool', label: 'advisorModeTool', hint: 'advisorModeToolHint' },
    { id: 'proactive', label: 'advisorModeProactive', hint: 'advisorModeProactiveHint' },
];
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
function withStoredChoice(options, value) {
    return value && !options.some(option => option.id === value)
        ? [...options, { id: value, label: value }]
        : options;
}
/** Render only controls for user-owned settings, never kind definitions. */
export function AdvisorSettingsView(props) {
    const { t } = props;
    const id = useId();
    const busy = props.write === 'saving' || props.settingWrite === 'saving'
        || props.pending !== undefined || props.settingPending !== undefined;
    const locked = props.disabled || busy;
    const catalogueReady = props.catalogue === 'ready';
    // The route and the switch are independent: a route is configuration, the
    // switch only says whether consultation runs. Locking the pickers behind the
    // switch forced the order "turn it on, then discover you must choose a
    // model", and left the page unusable while a deployment ships no default.
    // Only real unavailability locks a route here — the document, a pending
    // write, or a catalogue that has not loaded.
    const routeLocked = locked || !catalogueReady;
    const status = props.disabled ? t('readOnly')
        : props.settingWrite === 'failed' || props.write === 'failed' ? t('advisorSaveFailed')
            : busy ? t('saving')
                : props.settingWrite === 'saved' || props.write === 'saved' ? t('advisorSaved')
                    : '';
    useEffect(() => {
        if (props.catalogue === 'idle')
            props.loadCatalogue();
    }, [props.catalogue, props.loadCatalogue]);
    return (_jsxs("div", { className: css.page, children: [_jsx("h2", { className: css.title, children: t('tabAdvisors') }), !props.advisorsSupported ? (_jsx("p", { className: css.empty, role: "status", children: t('advisorUnavailable') })) : (_jsxs(_Fragment, { children: [ADVISOR_KINDS.map((spec) => {
                        const entry = props.advisors[spec.kind];
                        const enabled = entry?.enabled ?? false;
                        const providerId = entry?.provider ?? '';
                        const modelId = entry?.model ?? '';
                        const effortId = entry?.thinkingEffort ?? '';
                        const provider = props.providers.find(choice => choice.id === providerId);
                        const model = provider?.models.find(choice => choice.id === modelId);
                        const entryLocked = locked;
                        return (_jsxs("section", { className: css.card, "aria-labelledby": `${id}-${spec.kind}-title`, children: [_jsxs("div", { className: css.cardHead, children: [_jsxs("div", { className: css.rowMain, children: [_jsx("h3", { id: `${id}-${spec.kind}-title`, className: css.cardTitle, children: spec.label }), _jsx("span", { className: css.hint, children: spec.description })] }), _jsx(Switch, { checked: enabled, disabled: entryLocked, label: `${t('advisorEnabled')}: ${spec.label}`, onChange: next => { props.onEntry(spec.kind, { enabled: next }); } })] }), _jsxs("div", { className: css.fields, role: "group", "aria-label": spec.label, children: [_jsx(FieldPicker, { label: t('provider'), value: providerId, options: withStoredChoice([
                                                { id: '', label: t('advisorRouteUnset') },
                                                ...props.providers.map(choice => ({ id: choice.id, label: choice.name })),
                                            ], providerId), disabled: routeLocked, onChange: provider => {
                                                props.onEntry(spec.kind, { provider, model: '', thinkingEffort: '' });
                                            } }), _jsx(FieldPicker, { label: t('model'), value: modelId, options: withStoredChoice([
                                                { id: '', label: t('advisorRouteUnset') },
                                                ...(provider?.models ?? []).map(choice => ({ id: choice.id, label: choice.name })),
                                            ], modelId), 
                                            // A model belongs to a provider, so this one still waits for
                                            // the provider above it — that is a data dependency, not the
                                            // switch.
                                            disabled: routeLocked || provider === undefined, onChange: model => { props.onEntry(spec.kind, { model, thinkingEffort: '' }); } }), _jsx(FieldPicker, { label: t('effort'), value: effortId, options: withStoredChoice([
                                                { id: '', label: t('effortDefault') },
                                                ...(model?.efforts ?? []).map(choice => ({ id: choice.id, label: choice.name })),
                                            ], effortId), disabled: routeLocked || model === undefined || model.efforts.length === 0, onChange: thinkingEffort => { props.onEntry(spec.kind, { thinkingEffort }); } })] }), props.catalogue === 'error' ? _jsx("p", { className: css.failure, role: "alert", children: t('modelsFailed') }) : null, props.cataloguePartial ? _jsx("p", { className: css.hint, role: "status", children: t('modelsPartial') }) : null] }, spec.kind));
                    }), _jsxs("section", { className: css.card, "aria-labelledby": `${id}-mode-title`, children: [_jsx("h3", { id: `${id}-mode-title`, className: css.cardTitle, children: t('advisorModeTitle') }), _jsx("p", { id: `${id}-mode-hint`, className: css.hint, children: t('advisorModeHint') }), _jsx("div", { className: css.modeList, role: "radiogroup", "aria-labelledby": `${id}-mode-title`, "aria-describedby": `${id}-mode-hint`, children: MODE_COPY.map(choice => (_jsxs("label", { className: css.mode, "data-selected": props.mode === choice.id, children: [_jsx("input", { type: "radio", name: `${id}-advisor-mode`, value: choice.id, checked: props.mode === choice.id, disabled: locked, "aria-describedby": `${id}-mode-${choice.id}-hint`, onChange: () => { props.onMode(choice.id); } }), _jsxs("span", { className: css.modeText, children: [_jsx("span", { className: css.rowName, children: t(choice.label) }), _jsx("span", { id: `${id}-mode-${choice.id}-hint`, className: css.hint, children: t(choice.hint) })] })] }, choice.id))) })] }), _jsx("div", { className: css.status, role: "status", children: status })] }))] }));
}
