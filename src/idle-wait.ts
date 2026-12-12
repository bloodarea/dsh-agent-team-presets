/**
 * Observe the Team Leader's `wait_agent` calls so a caller can re-judge team
 * state while it waits.
 *
 * `wait_agent` is a leaf tool with no callback surface of its own, so the only
 * honest place to learn that a Leader is parked is the tool dispatch pipeline.
 * `tools/execute` is an around-dispatch waterfall, which means this module can
 * report the start and end edges without touching the call: the execution is
 * read, never written, and `next()` is awaited and returned unchanged. A
 * wrapper that changed the call or its result would be a second implementation
 * of waiting rather than an observer of it.
 *
 * One Agent may hold several waits at once, because a `run_code` program can
 * dispatch `wait_agent` from inside the model call that started it. Every live
 * call is therefore kept under its own root call id, and the Agent's newest one
 * is what callers see. The end edge always reports `undefined` for the call
 * that stopped, so a listener that needs the Agent's authoritative state reads
 * `waitOf(agent)` instead of trusting the argument.
 *
 * @module dsh-agent-team-presets/idle-wait
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
// The subagent lifecycle events are declared by the runtime that publishes
// them, so this module has to load that declaration to name them at all. It
// binds no runtime value: nothing here calls into the subagent service.
import type {} from '@deepseek-ai/dsh-subagent'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'

const LOG = 'agent-team-presets'

/** One live `wait_agent` call, keyed by the Agent that made it. */
export interface WaitCall {
  readonly agent: Agent
  readonly rootCallId: ToolCallId
  /** True when the call runs inside a composite tool such as `run_code`. */
  readonly nested: boolean
  readonly startedAt: number
}

/** Observe `wait_agent` calls and report transitions to the caller. */
export function registerWaitObserver(ctx: Context, options: {
  /** Called when a wait starts, ends, or when relevant team state may have changed. */
  readonly onChange: (call: WaitCall | undefined, agent: Agent) => void
}): {
  /** The live wait for one Agent, if any. */
  waitOf(agent: Agent): WaitCall | undefined
  /** Every Agent currently waiting. */
  readonly waiting: readonly WaitCall[]
  dispose(): void
} {
  // The outer key is the Agent instance rather than its id: a Session that is
  // replaced never inherits the previous Agent's parked state.
  const waits = new Map<Agent, Map<ToolCallId, WaitCall>>()
  let disposed = false

  function waitOf(agent: Agent): WaitCall | undefined {
    const calls = waits.get(agent)
    if (calls === undefined) return undefined
    // Map iteration is insertion order, so `>=` lets a same-millisecond start
    // win the tie and keeps "newest" stable instead of dependent on clock grain.
    let latest: WaitCall | undefined
    for (const call of calls.values()) {
      if (latest === undefined || call.startedAt >= latest.startedAt) latest = call
    }
    return latest
  }

  function begin(agent: Agent, rootCallId: ToolCallId, nested: boolean): WaitCall {
    const call: WaitCall = { agent, rootCallId, nested, startedAt: Date.now() }
    let calls = waits.get(agent)
    if (calls === undefined) {
      calls = new Map()
      waits.set(agent, calls)
    }
    calls.set(rootCallId, call)
    return call
  }

  function end(agent: Agent, call: WaitCall): void {
    const calls = waits.get(agent)
    if (calls === undefined) return
    // Only the record this call created may be removed. A later wait that
    // reused the same root call id must survive an earlier one's cleanup.
    if (calls.get(call.rootCallId) === call) calls.delete(call.rootCallId)
    if (calls.size === 0) waits.delete(agent)
  }

  function notify(call: WaitCall | undefined, agent: Agent): void {
    // Once disposed there is no observer left to inform, and an end edge that
    // arrives during unwinding would describe a record this module already dropped.
    if (disposed) return
    // A listener's failure is the listener's failure: the tool call it observes
    // has to complete exactly as it would without this observer.
    try {
      options.onChange(call, agent)
    } catch (error: unknown) {
      ctx.logger.warn(`${LOG}: idle wait observer failed for %s: %s`, agent.id, String(error))
    }
  }

  function notifyWaiting(): void {
    // Snapshot the Agents because a listener may dispose this observer, and a
    // Map being iterated while it is cleared would skip entries.
    for (const agent of [...waits.keys()]) {
      const call = waitOf(agent)
      if (call !== undefined) notify(call, agent)
    }
  }

  const offExecute = ctx.on('tools/execute', async (exec, next): Promise<ToolExecutionResult> => {
    const agent = exec.name === 'wait_agent' ? exec.agent : undefined
    if (disposed || agent === undefined) return next()
    const call = begin(agent, exec.rootCallId, exec.parent !== undefined)
    // The start edge is reported on a microtask, not here. Two reasons, both
    // about correctness rather than taste. A listener that steers would be
    // steering from inside another tool's dispatch, and a steer issued there can
    // re-enter this wrapper before the wait has subscribed — the wait then never
    // sees the input it was woken for. Deferring also makes the report true: the
    // wait is real only once the tool body is listening, which is exactly what
    // the next tick observes. A microtask is one turn of the event loop, not a
    // poll.
    queueMicrotask(() => {
      // The wait can settle or be cancelled before this runs. Reporting a start
      // for a call that is already gone would hand listeners a stale record.
      if (waitOf(agent) === call) notify(call, agent)
    })
    try {
      // Awaited inside the guard so every exit path — a settled wait, a thrown
      // failure, and caller cancellation — passes through the same cleanup.
      return await next()
    } finally {
      end(agent, call)
      notify(undefined, agent)
    }
  })

  const offStatus = ctx.on('agent/status', ({ agent }) => {
    if (disposed) return
    const call = waitOf(agent)
    if (call !== undefined) notify(call, agent)
  })

  const offInbox = ctx.on('agent/inbox/inserted', ({ agent }) => {
    if (disposed) return
    const call = waitOf(agent)
    if (call !== undefined) notify(call, agent)
  })

  // Subagent lifecycle payloads name the child, not the Agent waiting on it, so
  // every parked Leader has to re-judge its own team.
  const offStart = ctx.on('subagent/start', () => {
    if (disposed) return
    notifyWaiting()
  })

  const offEnd = ctx.on('subagent/end', () => {
    if (disposed) return
    notifyWaiting()
  })

  // A disposed Agent can no longer be reported as waiting. The dispatch
  // wrapper still owns the end edge when it unwinds, so this only guarantees
  // that no record outlives the Agent if that unwind never happens.
  const offDisposed = ctx.on('agent/disposed', ({ agent }) => { waits.delete(agent) })

  const offs = [offExecute, offStatus, offInbox, offStart, offEnd, offDisposed]

  return {
    waitOf,
    get waiting(): readonly WaitCall[] {
      return [...waits.keys()].flatMap(agent => {
        const call = waitOf(agent)
        return call === undefined ? [] : [call]
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const off of offs) off()
      waits.clear()
    },
  }
}
