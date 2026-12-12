import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/** Current-session Advisory gate. Model routes live on the plugin settings page. */
import { useState } from 'react';
import { Button, IconInfoOutlineRegular, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import css from './AdvisoryModeToggle.module.css';
/**
 * Render the per-Session gate.
 *
 * This is the runtime switch for one Session, not a configuration surface: the
 * advisor's route and the deployment-wide gate belong to the plugin settings
 * page, and duplicating either here would let the two disagree. The switch is
 * therefore the only control, and it is disabled while the deployment gate is
 * off — a Session cannot widen what the deployment closed.
 */
export function AdvisoryModeToggle(props) {
    const { locked, dismiss, reportFailure, requestAdvisoryEnabled, t } = props;
    const sessionId = String(props.sessionId);
    const state = props.useTeamPresets(snapshot => snapshot);
    const enabled = state.advisorySessions.includes(sessionId);
    const [pending, setPending] = useState(false);
    const [gateFailure, setGateFailure] = useState(null);
    const busy = pending || state.advisoryWrite === 'saving' || state.advisoryPending === sessionId;
    const gateDisabled = locked || state.status !== 'ready' || !state.writable
        || !state.advisorsSupported || busy || state.saving;
    const change = (next) => {
        if (gateDisabled)
            return;
        setPending(true);
        setGateFailure(null);
        void requestAdvisoryEnabled(next).then((failure) => {
            if (failure !== null) {
                setGateFailure(failure);
                reportFailure(failure);
            }
        }, (error) => {
            const failure = t('advisoryFailed', { message: error instanceof Error ? error.message : String(error) });
            setGateFailure(failure);
            reportFailure(failure);
        }).finally(() => { setPending(false); });
    };
    return (_jsxs("div", { className: css.panel, children: [_jsxs("div", { className: css.row, children: [_jsxs("span", { className: css.label, children: [_jsx("span", { children: t('advisoryLabel') }), _jsx(Tooltip, { label: t('advisoryDescription'), side: "top", delayMs: 300, maxWidth: 300, portal: true, openOnClick: true, children: _jsx(Button, { variant: "ghost", size: "sm", className: css.infoButton, "aria-label": t('advisoryInfoLabel'), children: _jsx(IconInfoOutlineRegular, { size: 11, "aria-hidden": "true" }) }) })] }), _jsx(Switch, { className: css.toggle, checked: enabled, disabled: gateDisabled, label: t('advisoryLabel'), onChange: next => { dismiss(); change(next); } })] }), gateFailure !== null ? _jsx("p", { className: css.failure, role: "alert", children: gateFailure }) : null] }));
}
