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
import type { AdvisorEntry, AdvisorMode } from '../types.ts';
import type { AdvisorWriteState, ProviderChoice } from './team-presets-controller.ts';
import type { TeamPresetsLocaleKey } from './locales.ts';
/** Stored configuration and the writes this page offers. */
export interface AdvisorSettingsViewProps {
    readonly advisors: Readonly<Record<string, AdvisorEntry>>;
    readonly advisorsSupported: boolean;
    readonly mode: AdvisorMode;
    readonly providers: readonly ProviderChoice[];
    readonly catalogue: 'idle' | 'loading' | 'ready' | 'error';
    readonly cataloguePartial: boolean;
    readonly write: AdvisorWriteState;
    readonly pending: string | undefined;
    readonly settingWrite: AdvisorWriteState;
    readonly settingPending: string | undefined;
    readonly disabled: boolean;
    readonly loadCatalogue: () => void;
    readonly t: (key: TeamPresetsLocaleKey, params?: Record<string, string>) => string;
    readonly onEntry: (kind: string, patch: Partial<AdvisorEntry>) => void;
    readonly onMode: (mode: AdvisorMode) => void;
}
/** Render only controls for user-owned settings, never kind definitions. */
export declare function AdvisorSettingsView(props: AdvisorSettingsViewProps): import("react").JSX.Element;
