import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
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
import { useState } from 'react';
import { IconChevronRightOutlineRegular, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import css from './AdvisoryModeToggle.module.css';
/** Registration key of this pane, also the summary row's `data-model-menu-pane`. */
export const ADVISORY_PANE_KEY = 'agent-team-presets-advisory';
/**
 * Whether this Session may see the row at all.
 *
 * The advisor is a root-Session feature: a subagent has no menu of its own to
 * consult from, and the official Team rows hide themselves on the same
 * condition, so both lists stay consistent about which Sessions have the entry.
 * @param props - the menu props, for the addressed and listed child projections.
 * @returns true when this Session is a root Session.
 */
function useRootSession(props) {
    // Both hooks run on every render, before any early return in the caller: a
    // conditional hook order would change the hook count when a Session turns out
    // to be a child, which React rejects.
    const addressedChild = props.useSession(snapshot => snapshot.subagent !== null);
    const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent');
    return !addressedChild && !listedChild;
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
export function AdvisoryModeToggle(props) {
    const { locked, openPane, t } = props;
    const sessionId = String(props.sessionId);
    const root = useRootSession(props);
    const state = props.useTeamPresets(snapshot => snapshot);
    if (!root)
        return null;
    const enabled = state.advisorySessions.includes(sessionId);
    // An unsupported deployment keeps the row, disabled: hiding it would make a
    // feature the reader has seen disappear without explanation, and the official
    // Agent-teamwork row dims itself in the same situation rather than vanishing.
    const unavailable = locked || state.status !== 'ready' || !state.advisorsSupported;
    return (_jsxs("button", { type: "button", role: "menuitem", className: css.summary, "data-model-menu-pane": ADVISORY_PANE_KEY, disabled: unavailable, onClick: () => { openPane({ key: ADVISORY_PANE_KEY, title: t('advisoryEnableLabel') }); }, children: [_jsx("span", { className: css.summaryLabel, children: t('advisoryLabel') }), _jsx("span", { className: css.state, children: t(enabled ? 'advisoryOn' : 'advisoryOff') }), _jsx(IconChevronRightOutlineRegular, { className: css.chevron, "aria-hidden": "true" })] }));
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
export function AdvisoryModePane(props) {
    const { locked, reportFailure, requestAdvisoryEnabled, t } = props;
    const sessionId = String(props.sessionId);
    const root = useRootSession(props);
    const state = props.useTeamPresets(snapshot => snapshot);
    const enabled = state.advisorySessions.includes(sessionId);
    const [pending, setPending] = useState(false);
    const [gateFailure, setGateFailure] = useState(null);
    if (!root)
        return null;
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
    return (_jsxs("div", { className: css.pane, children: [_jsxs("div", { className: css.row, children: [_jsx("span", { className: css.label, children: t('advisoryEnableLabel') }), _jsx(Switch, { className: css.toggle, checked: enabled, disabled: gateDisabled, label: t('advisoryEnableLabel'), onChange: change, autoFocus: true })] }), _jsx("p", { className: css.description, children: t('advisoryDescription') }), gateFailure !== null ? _jsx("p", { className: css.failure, role: "alert", children: gateFailure }) : null] }));
}
