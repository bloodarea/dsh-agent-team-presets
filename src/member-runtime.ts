/**
 * Member runtime coordination for preset-managed Team members.
 *
 * Preset member snapshots carry the route, persona, and policy before creation.
 * The serial `agent/created` callback installs `agentOptions`, `persona`, and
 * `toolFilter` to the subagent service, so a member arrives already created
 * with the Team Lead's route and the deployment's full tool surface. The one
 * public extension point that runs before the member's first request is the
 * serial, awaited `agent/created` event, so this module:
 *
 * 1. records the member's complete frozen configuration durably before the
 *    Team service is asked to create it, keyed by `(rootSessionId, name)` —
 *    the identity the roster already persists;
 * 2. on the creation edge, resolves that record through the official
 *    reserved child identity and installs the member-scoped route, persona,
 *    team context, and strict tool policy before creation resolves;
 * 3. re-installs for every later residency (a finished member is cold-resumed
 *    from its durable descriptor and re-emits `agent/created`);
 * 4. refuses rather than guesses: without a readable snapshot it neither
 *    creates a member nor reports one as managed, and a member that IS
 *    identified with a damaged snapshot vetoes its own creation.
 *
 * Nothing here patches the Host: every registration is an ordinary
 * Agent-scoped contribution owned by `agent.ctx`, and the Team service keeps
 * the roster, addressing, mailbox, and task board.
 * @module dsh-agent-team-presets/member-runtime
 */

import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { factsOfError } from './failure-classify.ts'
import type { FailureFacts } from './failure-classify.ts'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { PERSONA_PREFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import { foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import type { SubagentActivation } from '@deepseek-ai/dsh-subagent'
import { MEMBER_FRESH_PROVIDER, MEMBER_FORK_PROVIDER } from './member-identity.ts'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { openMemberStore } from './member-store.ts'
import type { MemberRecord, MemberStore } from './member-store.ts'
import type { StrictToolPolicy } from './tool-policy.ts'
import { guardPolicy, inheritedFilter } from './tool-policy.ts'

/** Prompt section one managed member's team context is registered under. */
export const MEMBER_TEAM_SECTION = 'agent-team-presets:member-team'

/** Diagnostics prefix for member-runtime failures. */
const LOG = 'agent-team-presets'

/**
 * The identity an official Team member is recognized by.
 *
 * Structurally identical to the Team service's `TeamMembership`, narrowed to
 * the two fields that name one member instance.
 */
export interface MemberMembership {
  /** The Team Lead Agent this member belongs to. */
  readonly root: Agent
  /** Exact teammate target, unique for the Team's lifetime. */
  readonly name: string
}

/** Everything one member instance is frozen with, captured before creation. */
export interface MemberIntent {
  /** The Team Lead Agent summoning the member. */
  readonly root: Agent
  /** Reserved child identity, persisted before the Host starts creation. */
  readonly childId?: string
  /** Exact instance target the member is created under. */
  readonly target: string
  /** Team preset identity the snapshot comes from. */
  readonly teamId: string
  /** Stable member identity inside the preset, when it carries one. */
  readonly roleId?: string | undefined
  /** Configured display name. */
  readonly displayName: string
  /** Configured role description. */
  readonly roleDescription: string
  /** Frozen own persona text. */
  readonly persona: string
  /** Frozen team context and division-of-labour text. */
  readonly teamSection: string
  /** Preset roster the division-of-labour text was rendered from. */
  readonly roster: MemberRecord['roster']
  /** Frozen route, or undefined to run on the Session's own route. */
  readonly route: MemberRecord['route']
  /** Frozen strict tool policy of this member's own slot. */
  readonly policy: StrictToolPolicy
  /** Subagent execution backend the member is created through. */
  readonly spawnContext: 'fresh' | 'fork'
}

/** Whether the durable member snapshot unit is usable. */
export type MemberStoreState =
  | { readonly kind: 'ready'; readonly store: MemberStore; readonly reason?: undefined }
  | { readonly kind: 'unavailable'; readonly store?: undefined; readonly reason: string }

/** Outcome of recording one member's frozen configuration before creation. */
export type MemberPrepare =
  | { readonly kind: 'ready'; readonly record: MemberRecord }
  | { readonly kind: 'refused'; readonly reason: string }

/** Outcome of claiming one live Agent as a managed member. */
export type MemberClaim =
  | { readonly kind: 'installed'; readonly record: MemberRecord }
  | { readonly kind: 'unmanaged' }
  | { readonly kind: 'invalid'; readonly reason: string }

/** One live member residency whose scoped registrations this runtime owns. */
interface MemberInstallation {
  readonly record: MemberRecord
  readonly dispose: () => void
}

/**
 * Refuse member creation when no durable snapshot channel exists.
 *
 * The text is model-facing: it reaches the captain as the member tool's error,
 * so it states which capability is missing instead of pretending the member
 * was created.
 */
const NO_STORE_REASON = 'The durable member configuration store is unavailable in this deployment, so a Team member '
  + 'cannot be given its frozen route, persona, and tool policy. Spawning a member is refused rather than letting it '
  + 'run on this Session\'s route with unrestricted tools.'

/** Why a creation that arrives while the activation is shutting down is refused. */
const NO_ADMISSION_REASON = 'This plugin activation is shutting down, so no new Team member can be created. '
  + 'The Team can summon members again after it is reloaded.'

/** Identity key of one member instance inside the failure-note table. */
function failureKey(rootSessionId: string, memberName: string): string {
  return `${rootSessionId}\u0000${memberName}`
}

/**
 * Owns the durable member snapshots and every scoped registration a managed
 * member runs under.
 *
 * One instance belongs to one plugin activation. The store opens
 * asynchronously; until it is confirmed open every member creation is refused,
 * because a member created without a durable snapshot could never be
 * re-scoped after a restart.
 */
export class MemberRuntime {
  private state: MemberStoreState | undefined
  private readonly ready: Promise<void>
  private readonly installations = new Map<Agent, MemberInstallation>()
  /**
   * Newest failure one member's own turn produced, keyed by Team identity.
   *
   * A member whose configured route is unusable fails inside its first turn, so
   * the Host reports only its own provisioning error ("initial prompt was not
   * durably accepted"). Capturing the member's real cause lets the creation
   * error name it instead of sending the captain hunting for a routing fault.
   */
  private readonly failures = new Map<string, string>()
  /**
   * The same failures, kept as normalized facts rather than prose.
   *
   * The string form is what a spawn refusal quotes; the structured form is what
   * the Watchdog classifies. Keeping both means a coarse read does not throw away
   * the code and status the recovery decision needs.
   */
  private readonly failureFacts = new Map<string, FailureFacts>()
  /** Live creations this activation started, so teardown can stop exactly them. */
  private readonly activations = new Set<SubagentActivation>()
  /** Whole member-creation transactions admitted by this activation. */
  private readonly inFlight = new Set<Promise<unknown>>()
  private closed = false

  /**
   * @param ctx - the plugin context that will carry the scoped registrations.
   */
  constructor(private readonly ctx: Context) {
    this.ready = this.open()
  }

  /** Open the durable unit and record why member injection stays disabled when it cannot. */
  private async open(): Promise<void> {
    try {
      const store = await openMemberStore(this.ctx)
      if (this.closed) {
        await store.close()
        return
      }
      this.state = { kind: 'ready', store }
    } catch (error: unknown) {
      if (this.closed) return
      this.state = { kind: 'unavailable', reason: `${NO_STORE_REASON} (${String(error)})` }
      // Loud on activation: a deployment that cannot keep member snapshots must
      // not look like one where preset members work.
      this.ctx.logger.warn(`${LOG}: %s: %s`, NO_STORE_REASON, String(error))
    }
  }

  /**
   * Wait until the durable unit has been opened or definitively refused.
   * @returns whether the store is usable, and why not when it is not.
   */
  async whenReady(): Promise<MemberStoreState> {
    await this.ready
    /* v8 ignore next -- only a close racing activation can leave no state. */
    return this.state ?? { kind: 'unavailable', reason: NO_STORE_REASON }
  }

  /**
   * Record one member's frozen configuration durably, before it can be created.
   * @param intent - the frozen configuration captured for this instance.
   * @returns the durable record, or the reason member creation must be refused.
   */
  async prepare(intent: MemberIntent): Promise<MemberPrepare> {
    if (this.closed) return { kind: 'refused', reason: NO_ADMISSION_REASON }
    const state = await this.whenReady()
    if (this.closed) return { kind: 'refused', reason: NO_ADMISSION_REASON }
    if (state.kind !== 'ready') return { kind: 'refused', reason: state.reason }
    const existing = state.store.get(intent.root.id, intent.target)
    const failedKey = failureKey(intent.root.id, intent.target)
    this.failures.delete(failedKey)
    this.failureFacts.delete(failedKey)
    if (existing !== undefined && existing.lifecycle === 'bound') {
      return {
        kind: 'refused',
        reason: `Teammate "${intent.target}" already identifies a preset-managed member of this Team `
          + `(child "${existing.childSessionId ?? 'unknown'}"); teammate names are never reused, so this creation is refused.`,
      }
    }
    const record: MemberRecord = {
      schemaVersion: 1,
      intentId: randomUUID(),
      rootSessionId: intent.root.id,
      memberName: intent.target,
      ...intent.childId === undefined ? {} : { childSessionId: intent.childId },
      teamId: intent.teamId,
      ...intent.roleId === undefined || intent.roleId === '' ? {} : { roleId: intent.roleId },
      displayName: intent.displayName,
      roleDescription: intent.roleDescription,
      persona: intent.persona,
      teamSection: intent.teamSection,
      roster: intent.roster.map(entry => ({ ...entry })),
      ...intent.route === undefined ? {} : { route: { ...intent.route } },
      policy: { mode: intent.policy.mode, allow: [...intent.policy.allow] },
      spawnContext: intent.spawnContext,
      lifecycle: 'intent',
      updatedAt: Date.now(),
    }
    try {
      await state.store.put(record)
    } catch (error: unknown) {
      return { kind: 'refused', reason: `the member configuration snapshot could not be persisted: ${String(error)}` }
    }
    return { kind: 'ready', record }
  }

  /**
   * Claim one Agent on its creation edge and install every scoped registration.
   *
   * `managed` is the durable identity this plugin's own execution aliases give
   * the child: the caller reads it from the child's establishing descriptor, and
   * it is what makes an unreadable or missing snapshot a refusal instead of
   * "not ours". An Agent with neither marker nor snapshot is left entirely
   * alone: native Teams, ordinary subagents, and provider-owned workers stay
   * upstream-owned, which is also the documented fate of a member an earlier
   * plugin version created before the marker existed.
   * @param agent - the Agent entering the registry.
   * @param membership - its resolved Team identity.
   * @param managed - whether the child's own establishing descriptor carries this plugin's member backend.
   * @returns whether the member was installed, is not plugin-managed, or is managed but unusable.
   * @throws when a managed member's scopes cannot be installed completely.
   */
  membershipFor(agent: Agent): MemberMembership | undefined {
    if (this.state?.kind !== 'ready') return undefined
    const record = this.state.store.values().find(row => row.childSessionId === agent.id)
    if (record === undefined) return undefined
    const root = this.ctx.agents.get(record.rootSessionId as Agent['id'])
    if (root === undefined || root.session.header.origin === 'subagent'
      || agent.session.header.parentSession !== root.id) return undefined
    return { root, name: record.memberName }
  }

  claim(agent: Agent, membership: MemberMembership, managed: boolean): MemberClaim {
    const installed = this.installations.get(agent)
    if (installed !== undefined) return { kind: 'installed', record: installed.record }
    const state = this.state
    if (state === undefined || state.kind !== 'ready') {
      // The snapshot channel is unusable. A native teammate is still left to
      // upstream, but a child the Host recorded as created through this
      // plugin's own backend must not resume on the deployment default.
      return managed
        ? { kind: 'invalid', reason: `${NO_STORE_REASON} The Host records teammate "${membership.name}" as created through this plugin's member backend, so it is refused instead of resuming without its frozen configuration.` }
        : { kind: 'unmanaged' }
    }
    let record = state.store.get(membership.root.id, membership.name)
    if (record === undefined) {
      return managed
        ? {
            kind: 'invalid',
            reason: `The Host records teammate "${membership.name}" as created through this plugin's member backend, but `
              + 'no frozen configuration snapshot for it can be read. Refusing to run it on default configuration.',
          }
        : { kind: 'unmanaged' }
    }
    if (record.rootSessionId !== membership.root.id || record.memberName !== membership.name) {
      return {
        kind: 'invalid',
        reason: `the stored configuration snapshot for teammate "${membership.name}" does not belong to Session `
          + `"${membership.root.id}"; refusing to create it rather than running it on default configuration.`,
      }
    }
    // Two invariant violations the snapshot can prove on its own: a creation
    // that never produced a child, and a binding to a different child. Neither
    // may be silently re-pointed at the Agent standing here now.
    if (record.lifecycle === 'failed') {
      return {
        kind: 'invalid',
        reason: `the stored configuration snapshot for teammate "${membership.name}" records a creation that produced `
          + 'no child; refusing to run a different child under that identity.',
      }
    }
    if (record.childSessionId !== undefined && record.childSessionId !== agent.id) {
      return {
        kind: 'invalid',
        reason: `the stored configuration snapshot for teammate "${membership.name}" is bound to child Session `
          + `"${record.childSessionId}", not to this Agent "${agent.id}"; refusing to rebind a member to another child.`,
      }
    }
    if (managed && record.lifecycle === 'intent' && record.childSessionId === undefined) {
      // A fresh child already has a descriptor before agent/created, so a
      // descriptor alone cannot bypass the new-generation admission check.
      // Only the establishing descriptor loaded from a previous residency
      // proves this child existed before the bind bookkeeping was lost.
      const events = agent.session.ownEvents()
      const established = events.find(event => event.type === 'subagent/descriptor')
      if (established !== undefined && established.seq < agent.session.firstLiveSeq) {
        let descriptor: ReturnType<typeof foldSubagentDescriptor>
        try { descriptor = foldSubagentDescriptor(events) } catch (error: unknown) {
          return { kind: 'invalid', reason: `the persisted member descriptor is invalid: ${String(error)}` }
        }
        const provider = record.spawnContext === 'fresh' ? MEMBER_FRESH_PROVIDER : MEMBER_FORK_PROVIDER
        if (descriptor?.mode !== 'continuable' || descriptor.provider !== provider
          || agent.session.header.parentSession !== membership.root.id) {
          return { kind: 'invalid', reason: 'the persisted member descriptor or parent does not match its frozen configuration; refusing to recover its child binding.' }
        }
        record = { ...record, lifecycle: 'bound', childSessionId: agent.id, updatedAt: Date.now() }
      }
    }
    // Every registration is owned by `agent.ctx`: a throw here rolls back the
    // partial install and the caller vetoes creation, so no member ever runs
    // under a half-applied policy.
    const observeFailure = agent.ctx.on('agent/error', ({ error }) => {
      const key = failureKey(membership.root.id, membership.name)
      this.failures.set(key, String(error))
      this.failureFacts.set(key, factsOfError(error))
    })
    let dispose: () => void
    try {
      dispose = installMemberScopes(agent, record)
    } catch (error: unknown) {
      observeFailure()
      throw error
    }
    this.installations.set(agent, {
      record,
      dispose: () => { observeFailure(); dispose() },
    })
    if (record.lifecycle === 'bound') {
      const binding = this.bind(agent, membership)
      this.inFlight.add(binding)
      void binding.finally(() => { this.inFlight.delete(binding) })
    }
    return { kind: 'installed', record }
  }

  /**
   * Read the newest failure one member's own turn reported.
   * @param rootSessionId - the Team Lead Session identity.
   * @param memberName - the exact teammate target.
   * @returns the captured failure text, or undefined when the member reported none.
   */
  failureOf(rootSessionId: string, memberName: string): string | undefined {
    return this.failures.get(failureKey(rootSessionId, memberName))
  }

  /**
   * Read the newest failure one member's own turn reported, as normalized facts.
   *
   * This is the classification input; `failureOf` stays the human-readable form
   * used in a spawn refusal.
   * @param rootSessionId - the Team Lead Session identity.
   * @param memberName - the exact teammate target.
   * @returns the captured facts, or undefined when the member reported none.
   */
  failureFactsOf(rootSessionId: string, memberName: string): FailureFacts | undefined {
    return this.failureFacts.get(failureKey(rootSessionId, memberName))
  }

  /**
   * Bind one created child Session to its durable snapshot.
   *
   * The snapshot was already durable before creation, so this write is
   * bookkeeping: a failure is reported and the member keeps running under the
   * configuration the snapshot already fixed.
   * @param agent - the created child Agent.
   * @param membership - its resolved Team identity.
   */
  async bind(agent: Agent, membership: MemberMembership): Promise<void> {
    const state = this.state
    if (state === undefined || state.kind !== 'ready') return
    const current = state.store.get(membership.root.id, membership.name)
    const installation = this.installations.get(agent)
    if (current === undefined || installation === undefined
      || current.rootSessionId !== membership.root.id || current.memberName !== membership.name
      || installation.record.rootSessionId !== membership.root.id || installation.record.memberName !== membership.name
      || installation.record.intentId !== current.intentId || current.lifecycle === 'failed'
      || (current.childSessionId !== undefined && current.childSessionId !== agent.id)) return
    if (current.lifecycle === 'bound' && current.childSessionId === agent.id) return
    const bound: MemberRecord = { ...current, lifecycle: 'bound', childSessionId: agent.id, updatedAt: Date.now() }
    // Preserve the verified child identity for this residency even if storage
    // fails; a later residency must independently prove it from its own log.
    this.installations.set(agent, { ...installation, record: bound })
    try {
      await state.store.put(bound)
    } catch (error: unknown) {
      this.ctx.logger.warn(
        `${LOG}: could not bind child "%s" to its member snapshot; the snapshot recorded before creation still governs it: %s`,
        agent.id,
        String(error),
      )
    }
  }

  /**
   * Mark one creation attempt as having produced no child.
   * @param rootSessionId - the Team Lead Session identity.
   * @param memberName - the exact teammate target.
   */
  async markFailed(rootSessionId: string, memberName: string): Promise<void> {
    const state = this.state
    if (state === undefined || state.kind !== 'ready') return
    const current = state.store.get(rootSessionId, memberName)
    if (current === undefined || current.lifecycle !== 'intent') return
    try {
      await state.store.put({ ...current, lifecycle: 'failed', updatedAt: Date.now() })
    } catch (error: unknown) {
      this.ctx.logger.warn(`${LOG}: could not record the failed creation of teammate "%s": %s`, memberName, String(error))
    }
  }

  /**
   * Every durable member record one Team root owns.
   *
   * The header roster shows members that have been summoned, not the roles a
   * Team could summon, so this reads the snapshots rather than Settings.
   * @param rootSessionId - the Team Lead Session identity.
   * @returns that root's records, ordered by member name.
   */
  recordsUnder(rootSessionId: string): MemberRecord[] {
    const state = this.state
    if (state === undefined || state.kind !== 'ready') return []
    return state.store.values()
      .filter(record => record.rootSessionId === rootSessionId && record.lifecycle !== 'failed')
      .sort((left, right) => left.memberName.localeCompare(right.memberName))
  }

  /**
   * Identify a preset-created child by its durable Session id, including cold
   * and failed instances. A reserved id cannot produce a badge until the target
   * plugin actually renders a card for that Session.
   * @param sessionId - the real child Session identity, never a graph node id.
   * @returns whether a stored creation snapshot owns this exact child.
   */
  async isPresetMember(sessionId: string): Promise<boolean> {
    await this.ready
    const state = this.state
    if (state?.kind !== 'ready') {
      throw new Error(state?.reason ?? NO_STORE_REASON)
    }
    return sessionId !== '' && state.store.hasChild(sessionId)
  }

  /**
   * Read the snapshot one Agent was installed from.
   * @param agent - a live Agent.
   * @returns its frozen record, or undefined when this Agent is not managed here.
   */
  recordFor(agent: Agent): MemberRecord | undefined {
    return this.installations.get(agent)?.record
  }

  /**
   * Release one Agent's scoped registrations.
   * @param agent - the Agent leaving the registry.
   * @returns whether this Agent had managed registrations to release.
   */
  release(agent: Agent): boolean {
    const installation = this.installations.get(agent)
    if (installation === undefined) return false
    this.installations.delete(agent)
    installation.dispose()
    return true
  }

  /** Release every registration this activation installed. */
  releaseAll(): void {
    for (const agent of [...this.installations.keys()]) this.release(agent)
  }

  /** Number of live residencies currently carrying managed registrations. */
  get installedCount(): number {
    return this.installations.size
  }

  /**
   * Retain one creation receipt so teardown stops the epoch this activation started.
   * @param activation - the receipt `startActivation` returned.
   * @returns the same receipt.
   */
  track<T extends SubagentActivation>(activation: T): T {
    this.activations.add(activation)
    return activation
  }

  /**
   * Stop every epoch this activation started.
   *
   * A cold-restored residency has no receipt here: rc.2 exposes no selective
   * disposal for one, so only the current work of those is interrupted.
   * @returns resolution once every retained epoch has settled.
   */
  async disposeActivations(): Promise<void> {
    const started = [...this.activations]
    this.activations.clear()
    await Promise.allSettled(started.map(activation => activation.dispose()))
  }

  /**
   * Release every registration and close the durable unit.
   * @returns resolution after the unit is released.
   */
  /**
   * Run one whole member-creation transaction under this activation's admission.
   *
   * Closing admission is what stops a late tool call from starting a new member
   * that nothing would own: the transaction is tracked from its first
   * synchronous step until it settles, so an unloading activation can wait for
   * it instead of racing it.
   * @param operation - the whole creation transaction.
   * @returns the operation's result.
   * @throws when this activation no longer admits new members.
   */
  async admit<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closed) throw new Error(NO_ADMISSION_REASON)
    const running = Promise.resolve().then(operation)
    this.inFlight.add(running)
    try {
      return await running
    } finally {
      this.inFlight.delete(running)
    }
  }

  /** Whether a new member-creation transaction may still start. */
  get admissionOpen(): boolean {
    return !this.closed
  }

  /**
   * Stop admitting creations and wait for every admitted transaction to settle.
   *
   * This is the first teardown step, before any live residency is touched: the
   * live scopes stay registered on `agent.ctx` until their own Agent is
   * disposed, so no member is ever left running without the policy it was
   * created under.
   * @returns resolution once no creation is still in flight.
   */
  async closeAdmission(): Promise<void> {
    this.closed = true
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight])
  }

  /**
   * Close creation admission and release the durable unit.
   *
   * Live residencies are deliberately NOT released here: their registrations
   * belong to `agent.ctx`, which outlives a plugin activation, and a member that
   * keeps running after an unload must keep the strict policy it was created
   * with. Callers that really are tearing the Agents down release them through
   * {@link releaseAll} or through the Agent's own disposal.
   * @returns resolution after the unit is released.
   */
  async close(): Promise<void> {
    await this.closeAdmission()
    this.failures.clear()
    this.failureFacts.clear()
    const state = this.state
    this.state = undefined
    if (state?.kind === 'ready') await state.store.close()
  }
}

/**
 * Install one managed member's complete scoped configuration atomically.
 *
 * The persona section deliberately reuses the deployment persona slot: a
 * member's own standing prompt REPLACES the deployment persona for that member
 * alone, exactly as an Agent preset does, instead of being appended beside a
 * conflicting one. The team-context section is plugin-namespaced and carries
 * the frozen division of labour. The strict guard is installed beside the
 * visibility restriction, because an allow-list that only hides tools is not a
 * permission boundary: nested PTC dispatch and own-layer tools still reach the
 * executor.
 * @param agent - the member Agent being initialized.
 * @param record - its frozen snapshot.
 * @returns the disposer releasing every registration it installed.
 * @throws when any registration fails, after rolling the partial install back.
 */
export function installMemberScopes(agent: Agent, record: MemberRecord): () => void {
  const disposers: Array<() => unknown> = []
  try {
    if (record.persona.trim() !== '') {
      disposers.push(agent.ctx.systemPrompt.section({
        name: PERSONA_PREFIX_SECTION,
        order: agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
        text: record.persona,
      }))
    }
    if (record.teamSection.trim() !== '') {
      disposers.push(agent.ctx.systemPrompt.section({
        name: MEMBER_TEAM_SECTION,
        order: agent.ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),
        text: record.teamSection,
      }))
    }
    const policy: StrictToolPolicy = { teamId: record.teamId, mode: record.policy.mode, allow: [...record.policy.allow] }
    // Keep the deployment's executor: rc.1 intentionally leaves an unavailable
    // selection after a scoped executor is unloaded. The awaited creation edge
    // checks that a custom member has a native surface before its first request.
    disposers.push(guardPolicy(agent, policy, { role: 'member', presentation: 'caller' }))
    const filter = inheritedFilter(agent, policy)
    if (filter !== undefined) disposers.push(agent.ctx.tools.restrict(filter))
    // Model selection is a durable Session choice, not a scoped registration.
    // Commit it only after every reversible scope installed successfully. On a
    // fork this supersedes the inherited Lead selection; on resume an identical
    // recorded choice is a no-op. Omitted effort resolves the member's defaults.
    if (record.route !== undefined) {
      agent.model.select({
        provider: record.route.provider,
        model: record.route.model,
        ...record.route.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: ReasoningEffortId(record.route.reasoningEffort) },
      })
    }
  } catch (error: unknown) {
    for (const dispose of disposers.reverse()) void dispose()
    throw error
  }
  return () => { for (const dispose of disposers.splice(0).reverse()) void dispose() }
}
