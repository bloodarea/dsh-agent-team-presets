// @vitest-environment jsdom
/**
 * The import dialog has to SAY that a role name will be summoned under a different
 * target.
 *
 * WHY this renders instead of asserting on the component source: the defect this
 * covers is "the reader was never told". A `toContain` on the source proves a
 * string exists in the file, not that it reaches the screen — and this dialog had
 * no render coverage at all.
 *
 * WHY it drives `createRoot` directly instead of `@testing-library/react`: the
 * library resolves inside the Harness checkout, whose own React copy renders the
 * tree. A component imported from this package then runs its hooks against the
 * other React's dispatcher and every hook throws `Cannot read properties of null`.
 * Module aliases cannot reach inside a shipped dependency, so this test mounts the
 * tree through this package's `react-dom` and asserts on the DOM it produces. What
 * has to be proven — whether the notice appears, which roles it names, and which
 * target each gets — is visible in that DOM; interaction is not what regressed.
 *
 * The other half of the guarantee (the settings page must not skip this dialog when
 * a target would be rewritten) lives in `failure-visibility.client.spec.ts`,
 * because that decision belongs to the section, not the dialog.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { TeamImportDialog } from '../src/client/TeamImportDialog.tsx'
import type { TeamImportDialogProps } from '../src/client/TeamImportDialog.tsx'
import { en } from '../src/client/locales.ts'
import type { TeamPresetImportPlan } from '../src/client/team-presets-controller.ts'
import type { TeamAgentPreset, TeamCaptainPreset } from '../src/types.ts'

/** Roots mounted by one test, unmounted afterwards so a failure cannot leak DOM. */
const mounted: { root: Root; host: HTMLElement }[] = []

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
})

/** Translate through the shipped English dictionary, so the copy asserted is the real one. */
const t: TeamImportDialogProps['t'] = key => en[key]

/** One incoming member with only the fields the dialog reads. */
function member(name: string): TeamAgentPreset {
  return {
    name,
    color: '',
    description: '',
    provider: '',
    model: '',
    reasoningEffort: '',
    tools: [],
    systemPrompt: '',
  }
}

/** One inspected import: a document with the supplied member names and targets. */
function plan(
  members: TeamAgentPreset[],
  targetRewrites: TeamPresetImportPlan['targetRewrites'] = [],
): TeamPresetImportPlan {
  const captain: TeamCaptainPreset = { name: 'captain', color: '', description: '', tools: [], systemPrompt: '' }
  return {
    transfer: {
      format: 'dsh-agent-team-preset',
      version: 2,
      team: { name: 'Imported', description: '', captain, members },
    },
    incoming: { id: '', name: 'Imported', description: '', captain, members },
    targetId: undefined,
    targetIndex: undefined,
    targetName: '',
    captainConflict: '',
    memberConflicts: [],
    suggestedTeamName: 'Imported',
    suggestedCaptainName: 'captain',
    targetRewrites,
  }
}

/** Mount the dialog into a fresh container and return its text. */
function mount(overrides: Partial<TeamImportDialogProps> = {}): string {
  const props: TeamImportDialogProps = {
    plan: plan([]),
    t,
    previewSkills: () => [],
    onCancel: () => {},
    onConfirm: () => {},
    ...overrides,
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => { root.render(<TeamImportDialog {...props} />) })
  // The dialog portals into `document.body`, so read the body, not the host.
  return document.body.textContent ?? ''
}

describe('the import dialog reports rewritten summon targets', () => {
  it('names each role that will be summoned under another target, with that target', () => {
    const text = mount({
      plan: plan([member('Game Lead'), member('审查者'), member('ok-builder')], [
        { slot: 0, name: 'Game Lead', target: 'member-1' },
        { slot: 1, name: '审查者', target: 'member-2' },
      ]),
    })
    // The heading and the note are the reader's only signal that the name shown is
    // NOT the address the captain will use.
    expect(text).toContain(en.importTargetRewrite)
    expect(text).toContain(en.importTargetRewriteHint)
    // Each rewritten role appears with the target it is actually summoned under.
    expect(text).toContain('Game Lead')
    expect(text).toContain('member-1')
    expect(text).toContain('审查者')
    expect(text).toContain('member-2')
    // A name that already is a target is absent, so the list stays actionable.
    expect(text).not.toContain('ok-builder')
  })

  it('renders nothing about targets when every name already is one', () => {
    const text = mount({ plan: plan([member('ok-builder')]) })
    expect(text).not.toContain(en.importTargetRewrite)
    expect(text).not.toContain(en.importTargetRewriteHint)
  })

  it('keeps the notice alongside the name collisions it shares the dialog with', () => {
    // Both facts describe what the reader is about to stage, so neither may replace
    // the other: one document can collide AND rewrite a target.
    const text = mount({
      plan: {
        ...plan([member('审查者')], [{ slot: 0, name: '审查者', target: 'member-1' }]),
        targetIndex: 0,
        targetId: 'team-1',
        targetName: 'Existing',
        suggestedTeamName: 'Existing 2',
      },
    })
    expect(text).toContain(en.importTeamConflict)
    expect(text).toContain(en.importTargetRewrite)
    expect(text).toContain('member-1')
  })

  it('renders the notice in the Chinese dictionary too', () => {
    // The copy ships in both dictionaries; a key present in one and missing from the
    // other is the failure that leaves a Chinese page with an English sentence.
    const zh = { ...en, importTargetRewrite: '这些角色会用另一个名字被召唤', importTargetRewriteHint: '角色名可以自由填写……' }
    const text = mount({
      plan: plan([member('审查者')], [{ slot: 0, name: '审查者', target: 'member-1' }]),
      t: key => zh[key],
    })
    expect(text).toContain('这些角色会用另一个名字被召唤')
    expect(text).toContain('审查者')
    expect(text).toContain('member-1')
  })
})
