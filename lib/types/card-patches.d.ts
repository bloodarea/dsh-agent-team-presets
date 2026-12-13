/**
 * Optional card-badge patches for other plugins' Agent cards.
 *
 * Neither dsh-context nor dsh-better-sidebar publishes a card extension point,
 * so marking the subagents a Team created on their cards requires replacing
 * that plugin's browser bundle with one built from the pinned source plus a
 * small registration service. This module owns that replacement: what a
 * supported target is, whether the installed copy is still the published
 * bundle or already ours, and how to swap it in and back out.
 *
 * Nothing here builds anything. Both replacements ship as prebuilt assets
 * (`assets/card-patches`) produced from the exact upstream revision named in
 * the catalog, so an install is an offline file swap. Every decision comes from
 * a content hash: a bundle matching neither the published original nor this
 * build's replacement is refused, because overwriting it would destroy an edit
 * this plugin cannot reproduce.
 *
 * Each target is pinned to one version. A target running any other version
 * reports `unsupported` rather than receiving a bundle built from different
 * source.
 * @module dsh-agent-team-presets/card-patches
 */
import type { CardPatchFileState, CardPatchResult, CardPatchTargetView } from './types.ts';
export type { CardPatchFileState, CardPatchResult, CardPatchTargetView };
/** One target plugin this build can patch, pinned to the version it was built for. */
export interface CardPatchTarget {
    /** Stable identity used by the settings page and the Remote methods. */
    readonly id: string;
    /** Package whose browser bundle is replaced. */
    readonly packageName: string;
    /** The one version this build's bundle was produced from. */
    readonly version: string;
    /** Upstream revision the bundle was built from, for the operator's audit. */
    readonly source: string;
    /** Prebuilt replacement, relative to `assets/card-patches`. */
    readonly asset: string;
    /**
     * Service name the replacement registers. The settings page reads its
     * presence in the live client to tell an installed patch from one that is on
     * disk but not yet served.
     */
    readonly service: string;
    /** sha256 of the bundle the package publishes; the only state one may overwrite. */
    readonly pristineSha256: string;
    /** sha256 of the prebuilt replacement; the only state one may restore from. */
    readonly patchedSha256: string;
}
/** Version of the shipped catalog overlay document; a different one is ignored. */
export declare const CARD_PATCH_CATALOG_VERSION = 1;
/**
 * Validate one overlay entry.
 *
 * The overlay is data, not code, so it may be edited by hand or written by an
 * older tool; every field is checked against the same shape the compiled
 * entries use. An entry that fails is a reason to ignore the whole document,
 * because acting on part of it would make "what does this build support"
 * depend on JSON key order.
 * @param candidate - one parsed entry.
 * @returns the normalized target.
 * @throws when any field is unusable.
 */
export declare function normalizeCatalogTarget(candidate: unknown): CardPatchTarget;
/**
 * Parse a shipped catalog overlay document.
 * @param text - the document text.
 * @returns every entry it declares.
 * @throws when the document or any entry is unusable.
 */
export declare function parseCardPatchCatalog(text: string): readonly CardPatchTarget[];
/**
 * Combine the compiled baseline with the shipped overlay.
 *
 * Entries are keyed by identity *and* version, not by identity alone: keeping
 * the already-supported versions is the whole point of shipping a replacement
 * per version, so rebuilding 0.84.1 must not drop 0.84.0 for the installations
 * still on it. Only the exact pair is replaced when the same version is rebuilt.
 * Compiled order is kept, because that is the order the settings page lists.
 * @param baseline - entries compiled into this build.
 * @param overlay - entries read from the shipped catalog.
 * @returns the merged catalog.
 */
export declare function mergeCatalogTargets(baseline: readonly CardPatchTarget[], overlay: readonly CardPatchTarget[]): readonly CardPatchTarget[];
/**
 * The distinct target identities, in catalog order.
 * @param targets - the catalog to read.
 * @returns one identity per target, first occurrence order.
 */
export declare function catalogIdentities(targets?: readonly CardPatchTarget[]): readonly string[];
/**
 * Every catalog entry for one identity.
 * @param id - the target identity.
 * @param targets - the catalog to read.
 * @returns its entries, oldest build first.
 */
export declare function catalogTargetsFor(id: string, targets?: readonly CardPatchTarget[]): readonly CardPatchTarget[];
/** Every version this build can patch: the compiled baseline plus the overlay. */
export declare const CARD_PATCH_TARGETS: readonly CardPatchTarget[];
/**
 * The file-system facts one patch operation depends on.
 *
 * Injected rather than read from ambient state so a test can point at a fixture
 * package instead of the running profile.
 */
export interface CardPatchEnvironment {
    /** Resolve one package name to its directory, or undefined when it is absent. */
    resolvePackage(packageName: string): string | undefined;
    /** Absolute directory this plugin owns for backups. */
    backupDirectory(): string;
    /** Absolute directory holding the prebuilt replacements. */
    assetDirectory(): string;
}
/**
 * The real environment, optionally bound to the profile the Host reports.
 *
 * Binding is what makes a non-`web` profile work: the Host publishes
 * `profileContext.dir`, and without it this module can only fall back to
 * launcher environment variables, which a GUI process does not necessarily
 * carry. An unbound environment therefore refuses to resolve rather than
 * guessing a profile and acting on the wrong one.
 * @param profileDirectory - `profileContext.dir` from the running Host.
 * @returns the environment every patch operation should use.
 */
export declare function cardPatchEnvironmentFor(profileDirectory?: string): CardPatchEnvironment;
/** The environment with no bound profile: env variables, or nothing. */
export declare const realCardPatchEnvironment: CardPatchEnvironment;
/**
 * Classify one installed target without changing anything.
 * @param target - the catalog entry.
 * @param env - the file-system facts to read through.
 * @returns the row the settings page renders.
 */
export declare function targetState(target: CardPatchTarget, env?: CardPatchEnvironment): CardPatchTargetView;
/**
 * Replace one target's browser bundle with the prebuilt replacement.
 *
 * The installed bytes are copied into this plugin's backup directory before the
 * replacement is written, and the write is a rename of a sibling file, so a
 * failure leaves the original in place. A target whose bundle is not the exact
 * published build is refused: restoring it later could not reproduce an edit
 * this plugin never saw.
 * @param target - the catalog entry.
 * @param env - the file-system facts to act through.
 * @returns the outcome and the resulting state.
 */
export declare function installCardPatch(target: CardPatchTarget, env?: CardPatchEnvironment): CardPatchResult;
/**
 * Restore one target's published browser bundle from this plugin's backup.
 * @param target - the catalog entry.
 * @param env - the file-system facts to act through.
 * @returns the outcome and the resulting state.
 */
export declare function uninstallCardPatch(target: CardPatchTarget, env?: CardPatchEnvironment): CardPatchResult;
/**
 * Resolve one catalog entry by target id.
 * @param id - the settings page's row identity.
 * @returns the entry, or undefined for an id this build does not ship.
 */
export declare function findCardPatchTarget(id: string): CardPatchTarget | undefined;
/**
 * Classify one identity by the version that is actually installed.
 *
 * Several catalog entries may exist for the same target, one per supported
 * upstream version; which one is relevant depends entirely on the installed
 * package, so the choice belongs here rather than at each call site. A version
 * this build has no replacement for reports `unsupported` and names the
 * versions it does ship, which is what tells an operator whether to update the
 * target plugin or this one.
 * @param entries - every catalog entry for one identity, oldest first.
 * @param env - the file-system facts to read through.
 * @returns the row the settings page renders.
 */
export declare function resolveTargetView(entries: readonly CardPatchTarget[], env?: CardPatchEnvironment): CardPatchTargetView;
/**
 * Resolve the catalog entry that matches the installed version of one target.
 * @param id - the target identity.
 * @param env - the file-system facts to read through.
 * @param targets - the catalog to read.
 * @returns the entry to patch, when this build has one for that exact version.
 */
export declare function resolveInstalledTarget(id: string, env?: CardPatchEnvironment, targets?: readonly CardPatchTarget[]): {
    target?: CardPatchTarget;
    view: CardPatchTargetView;
};
