/** Behaviour of the pure Team preset helpers both build faces share. */

import { describe, expect, it } from 'vitest'
import {
  captainBriefing, definitionFingerprint, findMember, findMemberById, findTeam, memberBriefing, memberTarget,
  memberTargets, memberTeamDivision, recordedMemberRole, selectedMember, selectedRoleId, selectedTeam,
  soloMemberBriefing, targetRewrites, toolMode, withSelection,
} from '../src/presets.ts'
import { editTeamPreset } from '../src/preset-editor.ts'
import type { TeamAgentPreset, TeamCaptainPreset, TeamPreset } from '../src/types.ts'

/** One member slot with only the fields a test exercises. */
function agent(name: string, description = ''): TeamAgentPreset {
  return {
    name,
    color: '',
    description,
    provider: '',
    model: '',
    reasoningEffort: '',
    tools: [],
    systemPrompt: '',
  }
}

/** One captain slot with only the fields a test exercises. */
function captain(name: string): TeamCaptainPreset {
  return { name, color: '', description: '', tools: [], systemPrompt: '' }
}

/** One Team preset with the supplied members. */
function team(members: TeamAgentPreset[]): TeamPreset {
  return { id: 'team-1', name: 'T', description: '', captain: captain('captain'), members }
}

describe('toolMode', () => {
  it('uses explicit modes and infers legacy mode from the saved list', () => {
    expect(toolMode({ ...agent('default'), toolMode: 'all' })).toBe('all')
    expect(toolMode({ ...agent('empty'), toolMode: 'custom' })).toBe('custom')
    expect(toolMode({ ...agent('configured'), tools: ['read'] })).toBe('custom')
    expect(toolMode(agent('empty'))).toBe('all')
  })
})

describe('definitionFingerprint', () => {
  it('ignores a member route, which a running task reads when it spawns', () => {
    const base = team([agent('reviewer', 'checks diffs')])
    const routed = team([{ ...agent('reviewer', 'checks diffs'), provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }])
    expect(definitionFingerprint(routed)).toBe(definitionFingerprint(base))
  })

  it('ignores an accent color, which the roster reads live', () => {
    const base = team([agent('reviewer')])
    const recolored: TeamPreset = {
      ...base,
      captain: { ...base.captain, color: '#123456' },
      members: [{ ...base.members[0]!, color: '#654321' }],
    }
    expect(definitionFingerprint(recolored)).toBe(definitionFingerprint(base))
  })

  it('reports every field a task freezes as a change', () => {
    const base = team([{ ...agent('reviewer', 'checks diffs'), toolMode: 'custom', tools: ['read'], systemPrompt: 'Review.' }])
    const variants: TeamPreset[] = [
      { ...base, name: 'renamed' },
      { ...base, description: 'purpose' },
      { ...base, id: 'team-2' },
      { ...base, captain: { ...base.captain, systemPrompt: 'Lead.' } },
      { ...base, members: [{ ...base.members[0]!, description: 'other role' }] },
      { ...base, members: [{ ...base.members[0]!, systemPrompt: 'Other.' }] },
      { ...base, members: [{ ...base.members[0]!, tools: ['write'], toolMode: 'custom' }] },
      { ...base, members: [] },
    ]
    for (const variant of variants) expect(definitionFingerprint(variant)).not.toBe(definitionFingerprint(base))
  })

  it('reads one effective tool policy as one definition', () => {
    const legacy = team([{ ...agent('reviewer'), toolMode: undefined, tools: [] }])
    const explicit = team([{ ...agent('reviewer'), toolMode: 'all', tools: [] }])
    expect(definitionFingerprint(explicit)).toBe(definitionFingerprint(legacy))
  })
})

describe('memberTarget', () => {
  it('keeps a name the Agent Teams service accepts', () => {
    expect(memberTarget(agent('reviewer'), 0, new Set())).toBe('reviewer')
  })

  it('transliterates a display name the service refuses', () => {
    expect(memberTarget(agent('审查者'), 1, new Set())).toBe('member-2')
  })

  it('never hands a teammate the reserved lead target', () => {
    expect(memberTarget(agent('lead'), 0, new Set())).toBe('member-1')
  })

  it('disambiguates a repeated target', () => {
    const used = new Set<string>(['reviewer'])
    expect(memberTarget(agent('reviewer'), 1, used)).toBe('reviewer-2')
  })
})

describe('memberTargets', () => {
  it('numbers the targets by declared order', () => {
    expect(memberTargets(team([agent('审查者'), agent('builder')])).map(entry => entry.target))
      .toEqual(['member-1', 'builder'])
  })
})

describe('targetRewrites', () => {
  it('reports nothing when every member name already is its target', () => {
    expect(targetRewrites(team([agent('observer'), agent('build-runner')]))).toEqual([])
    // Capitals normalize into the grammar, so they are not a rewrite either.
    expect(targetRewrites(team([agent('Observer')]))).toEqual([])
  })

  it('reports the members whose name cannot be their summon target', () => {
    // The three ways a name falls out of the target grammar: an inner space, a
    // non-Latin name, and the reserved word `lead`.
    expect(targetRewrites(team([agent('Game Lead'), agent('审查者'), agent('lead')]))).toEqual([
      { slot: 0, name: 'Game Lead', target: 'member-1' },
      { slot: 1, name: '审查者', target: 'member-2' },
      { slot: 2, name: 'lead', target: 'member-3' },
    ])
  })

  it('reports the target the member is actually summoned under, not a guess', () => {
    // `observer` is a usable name, so it keeps its own target and pushes the
    // fallback of the member before it — the report must match `memberTargets`.
    const roster = team([agent('Game Lead'), agent('observer')])
    const rows = targetRewrites(roster)
    expect(rows).toEqual([{ slot: 0, name: 'Game Lead', target: 'member-1' }])
    expect(rows[0]!.target).toBe(memberTargets(roster)[0]!.target)
  })

  it('never reports the captain, which has no derived target', () => {
    // The captain is addressed by role (`{ kind: 'captain' }`), so a captain name
    // outside the grammar is harmless and reporting it would be a false alarm.
    const named = { ...team([agent('observer')]), captain: captain('张队长') }
    expect(targetRewrites(named)).toEqual([])
  })

  it('reports an unnamed member rather than staying silent', () => {
    expect(targetRewrites(team([agent('')]))).toEqual([{ slot: 0, name: '', target: 'member-1' }])
  })
})

describe('findMember', () => {
  it('resolves by display name and by target, carrying the summoned target', () => {
    const preset = team([agent('审查者')])
    expect(findMember(preset, '审查者')).toMatchObject({ target: 'member-1' })
    expect(findMember(preset, 'member-1')?.member.name).toBe('审查者')
  })

  it('reports an unknown name', () => {
    expect(findMember(team([agent('builder')]), 'reviewer')).toBeUndefined()
  })
})

describe('summon target collisions', () => {
  it('reserves every usable display name and preserves free positional fallbacks', () => {
    const preset = team([agent('审查者'), agent('QA Reviewer'), agent(' MEMBER-1 '), agent('member-4')])
    expect(memberTargets(preset).map(row => row.target)).toEqual(['member-3', 'member-2', 'member-1', 'member-4'])
    expect(findMember(preset, 'member-1')?.member).toBe(preset.members[2])
    expect(findMember(preset, ' MEMBER-1 ')?.member).toBe(preset.members[2])
    expect(findMember(preset, '审查者')?.target).toBe('member-3')
    expect(findMember(preset, 'QA Reviewer')?.target).toBe('member-2')
    expect(captainBriefing(preset)).toContain('- member-3 (审查者)')
    expect(memberTeamDivision(preset, 'member-1')).toContain('- member-3 (审查者)')
  })

  it('skips explicit targets when numbering duplicate valid names in legacy presets', () => {
    const preset = team([agent('executor'), agent('EXECUTOR'), agent('executor-2')])
    expect(memberTargets(preset).map(row => row.target)).toEqual(['executor', 'executor-3', 'executor-2'])
    expect(findMember(preset, 'executor')?.member).toBe(preset.members[0])
    expect(findMember(preset, 'EXECUTOR')?.member).toBe(preset.members[1])
    expect(findMember(preset, 'executor-2')?.member).toBe(preset.members[2])
    expect(findMember(preset, 'Executor-3')?.member).toBe(preset.members[1])
  })

  it('edits the same member addressed by the summon lookup', () => {
    const preset = team([agent('审查者'), agent('executor'), agent('EXECUTOR'), agent('member-1')])
    const result = editTeamPreset(preset, { members: [
      { member: 'member-1', description: 'explicit target' },
      { member: 'EXECUTOR', description: 'exact display name' },
      { member: '审查者', description: 'free display name' },
    ] })
    expect(result).toMatchObject({
      ok: true,
      changed: ['member:member-1.description', 'member:executor-2.description', 'member:member-2.description'],
      team: { members: [
        { description: 'free display name' }, { description: '' },
        { description: 'exact display name' }, { description: 'explicit target' },
      ] },
    })
  })

  it('restores a legacy instance by its saved role instead of the current owner of its name', () => {
    const preset = team([{ ...agent('审查者'), id: 'review-role' }, { ...agent('member-1'), id: 'explicit-role' }])
    const record = { memberName: 'member-1', displayName: '审查者' }
    expect(recordedMemberRole(preset, record)).toBe('review-role')
    expect(recordedMemberRole(preset, { ...record, roleId: 'frozen-role' })).toBe('frozen-role')
    expect(recordedMemberRole(team([preset.members[1]!]), record)).toBeUndefined()
    expect(recordedMemberRole(team([agent('审查者'), ...preset.members]), record)).toBeUndefined()
  })
})

describe('withSelection', () => {
  it('adds, replaces, and clears one Session record', () => {
    const added = withSelection([], 's1', 'team-1')
    expect(added).toEqual([{ sessionId: 's1', teamId: 'team-1' }])
    expect(withSelection(added, 's1', 'team-2')).toEqual([{ sessionId: 's1', teamId: 'team-2' }])
    expect(withSelection(added, 's1', undefined)).toEqual([])
    expect(withSelection(added, 's2', 'team-2')).toHaveLength(2)
  })
})

describe('selectedTeam', () => {
  it('resolves the Team one Session selected', () => {
    const preset = team([])
    expect(selectedTeam([preset], [{ sessionId: 's1', teamId: 'team-1' }], 's1')).toBe(preset)
    expect(selectedTeam([preset], [], 's1')).toBeUndefined()
    expect(findTeam([preset], 'team-1')).toBe(preset)
  })
})

describe('captainBriefing', () => {
  it('names every summonable target with its description', () => {
    const text = captainBriefing(team([agent('builder', 'owns the build')]))
    expect(text).toContain('Team preset "T" is active')
    expect(text).toContain('- builder: owns the build')
  })

  it('keeps a display name whose target had to be transliterated', () => {
    const text = captainBriefing(team([agent('审查者', 'checks diffs')]))
    expect(text).toContain('- member-1 (审查者): checks diffs')
  })

  it('omits the description separator for a member without one', () => {
    const text = captainBriefing(team([agent('builder')]))
    expect(text).toContain('- builder')
    expect(text).not.toContain('- builder:')
  })

  it('states what the Team is for when it has a description', () => {
    const preset: TeamPreset = { ...team([agent('builder')]), description: 'Ships one feature' }
    expect(captainBriefing(preset)).toContain('Team preset "T" is active for this Session: Ships one feature')
  })

  it('states the captain its own configured role', () => {
    const preset: TeamPreset = { ...team([]), captain: { ...captain('team-lead'), description: '你是队长' } }
    expect(captainBriefing(preset)).toContain('You are its captain "team-lead": 你是队长')
  })

  it('states a captain name that carries no description', () => {
    expect(captainBriefing({ ...team([]), captain: captain('team-lead') }))
      .toContain('You are its captain "team-lead".')
  })

  it('adds nothing for a Team whose captain states nothing and which has no members', () => {
    expect(captainBriefing({ ...team([]), captain: captain('') })).toBe('')
  })

  it('falls back to the Team identity when it has no name', () => {
    const preset: TeamPreset = { ...team([]), name: '', description: 'Ships one feature' }
    expect(captainBriefing(preset)).toContain('Team preset "team-1" is active for this Session: Ships one feature')
  })
})

describe('memberBriefing', () => {
  it('states the Team it joined, its own role, and its system prompt', () => {
    const preset: TeamPreset = { ...team([]), name: '测试团队', description: '测试一下' }
    const member: TeamAgentPreset = { ...agent('ui-designer', 'ui设计师测试'), systemPrompt: '测试ui工程师' }
    expect(memberBriefing(preset, member, 'ui-designer'))
      .toBe('You are "ui-designer" on the Agent Team "测试团队": 测试一下\n\nYour role: ui设计师测试\n\n测试ui工程师')
  })

  it('names the display name when the target had to be transliterated', () => {
    expect(memberBriefing(team([]), agent('审查者', 'checks diffs'), 'member-1'))
      .toContain('You are "member-1" (审查者) on the Agent Team "T".')
  })

  it('omits the role line for a member without a description', () => {
    expect(memberBriefing(team([]), agent('builder'), 'builder'))
      .toBe('You are "builder" on the Agent Team "T".')
  })
})

describe('individual member selection', () => {
  /** One member carrying the stable identity a solo selection references. */
  const identified: TeamAgentPreset = { ...agent('reviewer', 'checks diffs'), id: 'role-1' }

  it('stores the member role and clears it when the captain is selected again', () => {
    const member = withSelection([], 's1', 'team-1', 'role-1')
    expect(member).toEqual([{ sessionId: 's1', teamId: 'team-1', roleId: 'role-1' }])
    expect(withSelection(member, 's1', 'team-1')).toEqual([{ sessionId: 's1', teamId: 'team-1' }])
    expect(withSelection(member, 's1', undefined)).toEqual([])
  })

  it('treats an empty stored role as the captain-led meaning', () => {
    expect(selectedRoleId({ sessionId: 's1', teamId: 'team-1' })).toBeUndefined()
    expect(selectedRoleId({ sessionId: 's1', teamId: 'team-1', roleId: '' })).toBeUndefined()
    expect(selectedRoleId({ sessionId: 's1', teamId: 'team-1', roleId: 'role-1' })).toBe('role-1')
    expect(withSelection([], 's1', 'team-1', '')).toEqual([{ sessionId: 's1', teamId: 'team-1' }])
  })

  it('resolves the selected member by stable identity, never by position', () => {
    const preset = team([agent('builder'), identified])
    expect(findMemberById(preset, 'role-1')).toBe(identified)
    expect(findMemberById(preset, 'missing')).toBeUndefined()
    expect(selectedMember([preset], [{ sessionId: 's1', teamId: 'team-1', roleId: 'role-1' }], 's1')).toBe(identified)
    expect(selectedMember([preset], [{ sessionId: 's1', teamId: 'team-1' }], 's1')).toBeUndefined()
  })

  it('builds a role card that names the member, the Team, and the direct-conversation rule', () => {
    const preset: TeamPreset = { ...team([identified]), name: '测试团队', description: '测试一下' }
    const text = soloMemberBriefing(preset, { ...identified, systemPrompt: '只看 diff。' })
    expect(text).toContain('You are "reviewer" on the Agent Team "测试团队": 测试一下')
    expect(text).toContain('Your role: checks diffs')
    expect(text).toContain('只看 diff。')
    expect(text).toContain('The user is talking with you directly in this Session.')
    expect(text).toContain('You are not the Team Lead')
  })

  it('still names a member that has no name, description, or standing prompt', () => {
    const text = soloMemberBriefing(team([]), agent(''))
    expect(text).toContain('You are a member on the Agent Team "T".')
    expect(text).toContain('You are not the Team Lead')
  })
})
