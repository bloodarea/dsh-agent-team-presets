/** Observe the Host's subagent tree and report unfinished work to the applied Team captain. */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { TeamPreset } from './types.ts';
import type { IdleWaitSources } from './idle-wait-notice.ts';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'team-watchdog': {
            kind: 'team-watchdog';
            form: 'notice';
            summary: string;
        };
    }
}
interface WatchdogOptions extends IdleWaitSources {
    readonly enabled: () => boolean;
    readonly teamOf: (captain: Agent) => Pick<TeamPreset, 'id' | 'name'> | undefined;
}
/** Register one observer set for the plugin lifetime. Runs are tracked independently of the switch. */
export declare function registerTeamWatchdog(ctx: Context, options: WatchdogOptions): {
    release: (captain: Agent) => void;
    settingsChanged(): void;
    dispose(): void;
};
export {};
