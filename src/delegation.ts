/**
 * Creation admission for preset-managed Team members.
 *
 * Creating a member is a new delegation generation, so the host's subagent
 * settings apply to it exactly as they do to the native delegation tools:
 *
 * - `subagents.resolveMaxDepth()` is the configured absolute depth cap, and the
 *   caller's own depth is read through the official `delegationDepthOf()`
 *   helper so a session header, not a volatile option, decides it;
 * - a fixed member route is checked against the live LLM registry before any
 *   durable intent or roster row exists, so an unusable route is reported with
 *   its exact cause rather than failing inside the member's first turn.
 *
 * The two differ on failure, by design. The depth check fails closed: a missing
 * service or an unreadable cap refuses the creation rather than being read as
 * "no limit". An unusable route does NOT refuse — a provider or model deleted
 * from the host after the Team was saved must not cost a Session its Team — so
 * it is reported to the caller, which applies its own fallback and says so. The
 * host's own atomic continuation capacity stays the only concurrency gate; this
 * module never counts running rows of its own.
 * @module dsh-agent-team-presets/delegation
 */

import type { Context } from '@deepseek-ai/cordis'
import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-subagent'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'

/** One member's configured route, as the frozen snapshot carries it. */
export interface MemberRouteRef {
  /** LLM provider route id. */
  readonly provider: string
  /** Provider-owned model id. */
  readonly model: string
  /** Adapter-owned reasoning effort, when the slot configured one. */
  readonly reasoningEffort?: string | undefined
}

/**
 * Refuse a creation whose child depth the host's configured cap does not allow.
 *
 * The check is about the NEXT generation only: waking an existing member again
 * is not another delegation level, so a lowered cap never invalidates the
 * identity of a member that already exists.
 * @param ctx - the plugin context carrying the subagent service.
 * @param caller - the Agent summoning the member.
 * @returns the refusal text, or undefined when the creation may proceed.
 */
export function depthRefusal(ctx: Context, caller: Agent): string | undefined {
  const subagents = ctx.get('subagents')
  if (subagents === undefined) {
    return 'this deployment composes no subagent service, so a new Team member\'s delegation depth cannot be '
      + 'checked against the configured limit; creation is refused rather than assumed unlimited.'
  }
  let cap: number | undefined
  try {
    cap = subagents.resolveMaxDepth()
  } catch (error: unknown) {
    return `the configured subagent depth limit could not be read (${String(error)}); creation is refused.`
  }
  if (cap === undefined) {
    // The deployment explicitly put depth under the execution backend. This
    // plugin creates members through that same backend, so the backend's own
    // `depthLimit` capability governs it exactly as it governs a native child.
    return undefined
  }
  if (!Number.isInteger(cap) || cap < 0) {
    return `the configured subagent depth limit (${String(cap)}) is not a non-negative integer; creation is refused.`
  }
  let parentDepth: number
  try {
    parentDepth = delegationDepthOf(caller)
  } catch (error: unknown) {
    return `the calling Agent's delegation depth could not be read (${String(error)}); creation is refused.`
  }
  if (!Number.isInteger(parentDepth) || parentDepth < 0) {
    return `the calling Agent reports an invalid delegation depth (${String(parentDepth)}); creation is refused.`
  }
  if (cap === 0) {
    return 'subagent delegation is disabled in this deployment (maximum depth 0), so no Team member can be created. '
      + 'Raise the subagent depth limit in the host settings to summon members.'
  }
  const childDepth = parentDepth + 1
  if (childDepth > cap) {
    return `creating a Team member here would put it at delegation depth ${childDepth}, beyond the configured `
      + `subagent depth limit ${cap} (this Agent is at depth ${parentDepth}). No member was created.`
  }
  return undefined
}

/**
 * Refuse a creation edge whose child the current depth cap no longer allows.
 *
 * This re-checks the admission on the awaited creation edge, where the child
 * Agent already exists: a settings change that landed while the creation was in
 * flight must not slip a member past the cap it was measured against. It is
 * only consulted for a creation that had no child yet — waking an existing
 * member again is not another generation.
 * @param ctx - the plugin context carrying the subagent service.
 * @param child - the child Agent being created.
 * @returns the refusal text, or undefined when the child may be created.
 */
export function createdDepthRefusal(ctx: Context, child: Agent): string | undefined {
  const subagents = ctx.get('subagents')
  if (subagents === undefined) {
    return 'this deployment composes no subagent service, so a new Team member\'s delegation depth cannot be '
      + 'verified at its creation edge; creation is refused rather than assumed unlimited.'
  }
  let cap: number | undefined
  try {
    cap = subagents.resolveMaxDepth()
  } catch (error: unknown) {
    return `the configured subagent depth limit could not be read (${String(error)}); creation is refused.`
  }
  if (cap === undefined) return undefined
  if (!Number.isInteger(cap) || cap < 0) {
    return `the configured subagent depth limit (${String(cap)}) is not a non-negative integer; creation is refused.`
  }
  let childDepth: number
  try {
    childDepth = delegationDepthOf(child)
  } catch (error: unknown) {
    return `the new member's delegation depth could not be read (${String(error)}); creation is refused.`
  }
  if (!Number.isInteger(childDepth) || childDepth < 0) {
    return `the new member reports an invalid delegation depth (${String(childDepth)}); creation is refused.`
  }
  if (cap === 0) {
    return 'subagent delegation is disabled in this deployment (maximum depth 0), so no Team member can be created. '
      + 'Raise the subagent depth limit in the host settings to summon members.'
  }
  if (childDepth > cap) {
    return `this Team member would run at delegation depth ${childDepth}, beyond the configured subagent depth limit `
      + `${cap}. It is refused before its first request; raise the subagent depth limit to summon it.`
  }
  return undefined
}

/**
 * Report why a member's configured fixed route is not usable in this deployment.
 *
 * An empty route means the member runs on the Session's own route, which the
 * session already proved usable, so there is nothing to verify. A configured
 * route is checked with the same public call the Host uses before dispatch —
 * `llm.resolveCallConfig()` — which rejects an unsupported explicit reasoning
 * effort before any provider I/O and never clamps it. The advisory model
 * catalog is deliberately not required to list the model: core routing accepts
 * ids it does not advertise, but a route the deployment cannot resolve at all
 * is reported here before anything durable is written.
 *
 * The text names the cause only. Each caller decides what to do about it — a
 * Team application and a member creation both fall back to the Session's own
 * model and disclose that — so this must never read as an action itself.
 * @param ctx - the plugin context carrying the LLM registry.
 * @param route - the member's configured route, or undefined when it inherits the Session route.
 * @returns the cause, or undefined when the route may be used.
 */
export async function routeRefusal(ctx: Context, route: MemberRouteRef | undefined): Promise<string | undefined> {
  if (route === undefined) return undefined
  const llm = ctx.get('llm')
  if (llm === undefined) {
    return `the member route "${route.provider}/${route.model}" cannot be verified because this deployment exposes `
      + 'no LLM registry'
  }
  let registered: boolean
  try {
    registered = llm.listProviders().some(provider => provider.id === route.provider)
  } catch (error: unknown) {
    return `the LLM provider list could not be read (${String(error)}), so the member route `
      + `"${route.provider}/${route.model}" cannot be verified`
  }
  if (!registered) {
    return `the configured member route "${route.provider}/${route.model}" names an LLM provider this deployment does `
      + 'not register'
  }
  const effort = route.reasoningEffort === undefined ? '' : ` with reasoning effort "${route.reasoningEffort}"`
  try {
    await llm.resolveCallConfig({
      provider: route.provider,
      model: route.model,
      ...route.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: ReasoningEffortId(route.reasoningEffort) },
    })
  } catch (error: unknown) {
    return `the configured member route "${route.provider}/${route.model}"${effort} is not usable in this deployment `
      + `(${String(error)})`
  }
  return undefined
}
