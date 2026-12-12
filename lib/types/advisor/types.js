/**
 * The contract between the advisor runtime, the `consult_advisor` tool, and the
 * Runtime-triggered review hooks.
 *
 * An advisor is an independent second-model consultation instance. It is never
 * a subagent and never a Team member: it holds no tools, owns no Team roster
 * slot, and only accepts and returns text. These types are deliberately narrow
 * so the two callers can be built and tested against the same interface.
 *
 * @module dsh-agent-team-presets/advisor/types
 */
export {};
