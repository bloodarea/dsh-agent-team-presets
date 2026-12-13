/**
 * Upstream recipes for the card-patch pipeline.
 *
 * Each entry answers the questions a rebuild needs and that nothing else can
 * answer: where the target's source lives, which tag a version resolves to, how
 * that source is built, which file is the browser bundle, and which markers
 * prove the card-badge patch actually landed.
 *
 * The runtime catalog (`src/card-patches.ts` plus the shipped overlay) is a
 * different document: it records finished artifacts and their hashes. Keeping
 * the two apart means a version bump never needs a code edit — the pipeline
 * writes artifacts and catalog entries, and the recipes here stay unchanged
 * unless an upstream project moves its source or changes how it builds.
 *
 * `markers` are the fail-closed check on patch adaptation: a source patch that
 * applies with fuzz can land in the wrong place, so every file the change is
 * supposed to touch must still contain the identifiers the change introduces.
 *
 * `patches` is a list, not one file, because an upstream that moves its source
 * makes an older patch stop applying. Each entry names the versions it was
 * written for; a rebuild picks the newest entry that claims the version, so
 * rebuilding an older release keeps using the patch that was verified against
 * it instead of silently fuzzing the newest one into place.
 */

/** One upstream this plugin can rebuild a patched browser bundle for. */
export const PIPELINE_TARGETS = Object.freeze([
  Object.freeze({
    id: 'dsh-context',
    packageName: 'dsh-context',
    /** Where the source is cloned from; version tags are `v<version>`. */
    repository: 'https://github.com/bowenliang123/dsh-context.git',
    tagPrefix: 'v',
    /** Card-badge service the built bundle must register. */
    service: 'contextAgentCardBadges',
    /**
     * One patch per source shape, newest first. 0.88+ reordered the Client
     * entry's imports, so the 0.84-era hunks only reach 0.87.x and the 0.94
     * baseline carries everything after it.
     */
    patches: [
      {
        file: 'contrib/agent-card-badges/dsh-context-0.94.1.patch',
        baseline: '0.94.1',
        versions: ['>=0.94.0 <0.95.0'],
      },
      {
        file: 'contrib/agent-card-badges/dsh-context-0.84.0-aa98b1231d5f.patch',
        baseline: '0.84.0',
        versions: ['>=0.84.0 <0.94.0'],
      },
    ],
    /** Install/build argv for the target's own toolchain. */
    install: ['install', '--frozen-lockfile'],
    build: ['run', 'build'],
    /** The Client bundle this plugin replaces after the build. */
    artifact: 'lib/client.js',
    /**
     * Post-patch source facts. Every listed file must still carry every marker:
     * that is what distinguishes "the patch landed" from "the patch applied".
     */
    markers: [
      { path: 'src/client/agent-card-badges.tsx', text: ['createAgentCardBadges', 'AgentCardBadgesService'] },
      { path: 'src/client/index.ts', text: ['contextAgentCardBadges'] },
      {
        path: 'src/client/components/agentGraph.tsx',
        text: ['AgentCardBadges', '<props.AgentCardBadges sessionId={node.id} />'],
      },
      { path: 'src/client/components/contextView.tsx', text: ['AgentCardBadges'] },
      { path: 'src/client/components/fleetView.tsx', text: ['AgentCardBadges'] },
    ],
  }),
  Object.freeze({
    id: 'dsh-better-sidebar',
    packageName: 'dsh-better-sidebar',
    repository: 'https://github.com/omdsh-dev/DSH-better-sidebar.git',
    tagPrefix: 'v',
    service: 'betterSidebarAgentCardBadges',
    /**
     * 0.34.0 moved the Tasks view into `src/client/tasks/` and renamed
     * `tasks-card.tsx` to `TasksCard.tsx`. The 0.34 baseline is the only one
     * that reaches that layout; 0.32/0.33 keep the older baseline they were
     * already built from (0.33.0 was built with it under fuzz).
     */
    patches: [
      {
        file: 'contrib/agent-card-badges/dsh-better-sidebar-0.34.0.patch',
        baseline: '0.34.0',
        /**
         * 0.35.0 and 0.35.1 changed the editor's selection popover and the
         * package metadata; none of the four files this patch touches moved.
         * The range is capped at 0.36.0 so the next upstream change to the
         * agent-card surface fails the rebuild instead of fuzzing into place.
         */
        versions: ['>=0.34.0 <0.36.0'],
      },
      {
        file: 'contrib/agent-card-badges/dsh-better-sidebar-0.32.0.patch',
        baseline: '0.32.0',
        versions: ['>=0.32.0 <0.34.0'],
      },
    ],
    install: ['install', '--frozen-lockfile'],
    build: ['run', 'build'],
    artifact: 'lib/client.js',
    markers: [
      { path: 'src/client/agent-card-badges.tsx', text: ['createAgentCardBadges', 'AgentCardBadgesService'] },
      // The Sidebar's Client entry is `.tsx`, unlike context's `.ts`.
      { path: 'src/client/index.tsx', text: ['betterSidebarAgentCardBadges', 'agentCardBadges.Badges'] },
      {
        // Both layouts are legitimate; `oneOf` says "either the moved files or
        // the pre-0.34 ones", so the same recipe covers every supported version.
        oneOf: [
          [
            { path: 'src/client/tasks/SubagentView.tsx', text: ['AgentCardBadges'] },
            { path: 'src/client/tasks/TasksGraph.tsx', text: ['AgentCardBadges'] },
            { path: 'src/client/tasks/TasksTree.tsx', text: ['AgentCardBadges'] },
            { path: 'src/client/tasks/TasksCard.tsx', text: ['props.badges'] },
          ],
          [
            { path: 'src/client/SubagentView.tsx', text: ['AgentCardBadges'] },
            { path: 'src/client/TasksGraph.tsx', text: ['AgentCardBadges'] },
            { path: 'src/client/TasksTree.tsx', text: ['AgentCardBadges'] },
            { path: 'src/client/tasks-card.tsx', text: ['props.badges'] },
          ],
        ],
      },
    ],
  }),
])

/**
 * Resolve one recipe by target identity.
 * @param {string} id - the catalog identity, such as `dsh-context`.
 * @returns {typeof PIPELINE_TARGETS[number] | undefined}
 */
export function findPipelineTarget(id) {
  return PIPELINE_TARGETS.find(target => target.id === id)
}

/**
 * Resolve the patch a rebuild of one version should apply.
 *
 * The newest entry whose `versions` range claims the version wins, so adding a
 * re-based patch never changes what an older release rebuilds with. A version
 * no entry claims is a refusal, not a guess: fuzzing a patch written for
 * another source shape is exactly the silent mis-application the marker check
 * exists to catch, and failing here says so before a build runs.
 * @param {typeof PIPELINE_TARGETS[number]} target - the recipe.
 * @param {string} version - upstream version to rebuild.
 * @returns {{file: string, baseline: string, versions: readonly string[]}} the patch.
 * @throws when no patch claims the version.
 */
export function patchForVersion(target, version) {
  const patches = target.patches ?? []
  const match = patches.find(entry => entry.versions.some(range => satisfies(range, version)))
  if (match === undefined) {
    const known = patches.map(entry => `${entry.baseline} (${entry.versions.join(', ')})`)
    throw new Error(
      `${target.id} has no source patch for ${version}; known baselines: ${known.length === 0 ? 'none' : known.join(', ')}`,
    )
  }
  return match
}

/**
 * Whether one semver version falls inside a simple `>=x <y` style range.
 *
 * Only the comparators this registry actually uses are supported; anything else
 * throws rather than quietly matching, because a range nobody can evaluate is a
 * recipe bug that would otherwise turn into "every version uses this patch".
 * @param {string} range - space-separated comparators, all of which must hold.
 * @param {string} version - the version to test.
 * @returns {boolean} whether every comparator holds.
 */
export function satisfies(range, version) {
  const current = parseVersion(version)
  return range.trim().split(/\s+/).every((comparator) => {
    const match = /^(>=|<=|>|<|=)(.+)$/.exec(comparator)
    if (match === null) throw new Error(`unsupported version comparator ${JSON.stringify(comparator)}`)
    const [, operator, bound] = match
    const order = compareVersions(current, parseVersion(bound))
    if (operator === '>=') return order >= 0
    if (operator === '<=') return order <= 0
    if (operator === '>') return order > 0
    if (operator === '<') return order < 0
    return order === 0
  })
}

/**
 * Parse the numeric core and prerelease of one semver version.
 * @param {string} version - a semver version.
 * @returns {{core: number[], prerelease: string[]}} the parsed parts.
 */
function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version)
  if (match === null) throw new Error(`not a semver version: ${JSON.stringify(version)}`)
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/**
 * Order two parsed versions the way semver does: numeric core, then prerelease
 * identifiers, with a release sorting above any of its prereleases.
 * @param {{core: number[], prerelease: string[]}} left - one version.
 * @param {{core: number[], prerelease: string[]}} right - the other.
 * @returns {number} negative, zero or positive.
 */
function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    const difference = left.core[index] - right.core[index]
    if (difference !== 0) return difference
  }
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return right.prerelease.length - left.prerelease.length
  }
  for (let index = 0; index < Math.max(left.prerelease.length, right.prerelease.length); index += 1) {
    const a = left.prerelease[index]
    const b = right.prerelease[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric && Number(a) !== Number(b)) return Number(a) - Number(b)
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1
    if (a !== b) return a < b ? -1 : 1
  }
  return 0
}
