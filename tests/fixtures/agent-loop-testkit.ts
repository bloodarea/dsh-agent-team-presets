/**
 * The subset of `@deepseek-ai/dsh-agent-loop-testkit` this repository uses,
 * reimplemented against the installed Host.
 *
 * The published testkit has no 0.3.0-rc.1 release: its only 0.3 build is
 * `0.3.0-alpha.1`, which peer-conflicts with rc.1 and still mounts the removed
 * `dsh-tool-executor-*` packages. The three helpers below are thin compositions
 * of Host plugins, so they are restated here against the packages rc.1 actually
 * ships. Nothing here is production code.
 * @module dsh-agent-team-presets/tests/fixtures/agent-loop-testkit
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentOptions, InboxTarget } from '@deepseek-ai/dsh-agent'
import type { SessionHeader, SessionId, UserMessage } from '@deepseek-ai/dsh-session'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService from '@deepseek-ai/dsh-tools'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as PtcRegistry from '@deepseek-ai/dsh-tool-registry-ptc'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'

/** Configuration forwarded to the prerequisite service plugins. */
export interface AgentLoopTestDependenciesOptions {
  /** Mount the real directory owner and a local filesystem for directory-aware tests. */
  readonly workingDirectory?: boolean
  /** Configuration for the system-prompt registry. */
  readonly systemPrompt?: Record<string, unknown>
  /** Configuration for the tool registry. */
  readonly tools?: {
    readonly mode?: 'native' | 'ptc'
    readonly maxParallelSubCalls?: number
  }
}

/** Test driver for production Agents created by a mounted AgentLoop. */
export interface AgentLoopTestHarness {
  /**
   * Create a production Agent and fresh Session owned by the harness context.
   * @param id - shared Agent and Session identity.
   * @param options - concrete loop options.
   * @param meta - optional fresh-session workspace metadata.
   * @returns the published production Agent after creation completes.
   */
  create(id: SessionId, options?: AgentOptions, meta?: Pick<SessionHeader, 'cwd'>): Promise<Agent>
  /**
   * Admit pending messages through the production loop driver's claim operation.
   * @param agent - Agent returned by this harness's `create` method.
   * @param target - boundary whose pending input is admitted.
   * @param turn - turn that owns the admitted messages.
   * @returns next-step messages followed by one next-turn message when requested.
   */
  claim(agent: Agent, target: InboxTarget, turn: number): UserMessage[]
}

/**
 * Mount the Host services an AgentLoop needs before it can be composed.
 *
 * DSH 0.3 replaced the executor slot with root registries, so the tool layer is
 * mounted as `dsh-tool-registry-native` or `dsh-tool-registry-ptc` instead of
 * the removed `dsh-tool-executor-*` packages.
 * @param ctx - test context that owns the mounted services.
 * @param options - optional service configuration forwarded without mutation.
 */
export async function mountAgentLoopTestDependencies(
  ctx: Context,
  options: AgentLoopTestDependenciesOptions = {},
): Promise<void> {
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  // The projection registry reads `sessionData`; 0.3 requires its provider to
  // be present first. The persisted implementation is the one that defines the
  // `createData` every Session creation goes through.
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, options.systemPrompt ?? {})
  if (options.workingDirectory === true) {
    if (ctx.get('fs') === undefined) await ctx.plugin(FsLocal)
    await ctx.plugin(WorkingDirectory)
  }
  await ctx.plugin(ToolsService)
  if (options.tools?.mode === 'ptc') {
    await ctx.plugin(PtcRegistry, {
      // The model-facing program entry name; a root registry uses `run_code`.
      name: 'run_code',
      ...options.tools.maxParallelSubCalls === undefined
        ? {}
        : { maxParallelSubCalls: options.tools.maxParallelSubCalls },
    })
  } else {
    await ctx.plugin(NativeRegistry)
  }
  await ctx.plugin(AgentRegistry)
}

/**
 * Mount the production AgentLoop and expose its narrow test-driver operations.
 * @param ctx - test context with the AgentLoop prerequisite services active.
 * @returns a driver that creates production Agents and claims their real Inbox.
 */
export async function mountAgentLoopTestHarness(ctx: Context): Promise<AgentLoopTestHarness> {
  await ctx.plugin(AgentLoop)
  return {
    create: async (id, options = {}, meta = {}) => ctx.agentLoop.create(id, options, meta),
    claim: (agent, target, turn) => agent.inbox.claim(target, turn),
  }
}

/**
 * Declare the working-directory fixture service this repository's member tests
 * read, when the Host build does not mount one itself.
 *
 * The published helper exists to give directory-aware tests a real owner; the
 * installed rc.1 packages expose the same owner through `dsh-working-directory`,
 * which `mountAgentLoopTestDependencies` mounts when asked. Tests that call this
 * before mounting keep the call order they were written with.
 * @param ctx - test context that will own the fixture.
 */
export function provideWorkingDirectoryFixture(ctx: Context, defaultDirectory = process.cwd()): void {
  // Supply fixed directory values without filesystem checks or durable changes,
  // exactly as the published helper does: tests only need the service present.
  const get = (session: { header: { cwd?: string } }): string => session.header.cwd ?? defaultDirectory
  ctx.provide('workingDirectory', {
    defaultDirectory,
    get,
    ensure: (agent: { session: { header: { cwd?: string } } }) => Promise.resolve(get(agent.session)),
  })
}
