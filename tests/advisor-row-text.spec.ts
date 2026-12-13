/**
 * The advisor row's wait text.
 *
 * The row itself is a React component whose clock cannot be driven from a test
 * without a renderer, so the two decisions worth pinning are pinned as pure
 * functions: how a duration is worded, and that a clock that moves backwards
 * cannot print a negative wait.
 */

import { describe, expect, it } from 'vitest'
import { durationText, effortLevelOf, routeParts, secondsSince, stateWord } from '../src/client/AdvisorToolRow.tsx'
import { zh } from '../src/client/locales.ts'

/** Translate through the real Chinese dictionary, so a missing key fails here. */
const t = (key: Parameters<typeof durationText>[1] extends (k: infer K) => string ? K : never): string => {
  const value = (zh as Record<string, string>)[key]
  if (value === undefined) throw new Error(`missing locale key: ${key}`)
  return value
}

describe('advisor row wait text', () => {
  it('words a sub-minute wait in seconds', () => {
    expect(durationText(38, t)).toBe('38 秒')
  })

  it('words a whole number of minutes without a trailing zero-seconds', () => {
    expect(durationText(120, t)).toBe('2 分')
  })

  it('words a mixed wait in both units', () => {
    expect(durationText(252, t)).toBe('4 分 12 秒')
  })

  it('never prints a negative wait when the clock moves backwards', () => {
    // A system clock correction must not turn the row into "-3 秒".
    expect(secondsSince(10_000, 7_000)).toBe(0)
  })

  it('rounds to the nearest second rather than truncating', () => {
    expect(secondsSince(0, 2_600)).toBe(3)
  })
})

describe('advisor route badge', () => {
  it('reads the structured route the Host reports', () => {
    // A model id may contain slashes (`codex/gpt-6.2-sol`), so the parts must
    // come from the separate fields rather than from splitting a joined string.
    expect(routeParts({ provider: 'magpie', model: 'codex/gpt-6.2-sol', thinkingEffort: 'high' }))
      .toEqual({ provider: 'magpie', model: 'codex/gpt-6.2-sol', effort: 'high' })
  })

  it('omits the effort when the route sets none', () => {
    expect(routeParts({ provider: 'magpie', model: 'deepseek-chat', thinkingEffort: '' }))
      .toEqual({ provider: 'magpie', model: 'deepseek-chat' })
  })

  it('falls back to a joined route for a record written before the effort existed', () => {
    expect(routeParts({ model: 'magpie/deepseek-chat' })).toEqual({ provider: 'magpie', model: 'deepseek-chat' })
  })

  it('refuses a route it cannot split rather than inventing a provider', () => {
    expect(routeParts(undefined)).toBeUndefined()
    expect(routeParts({})).toBeUndefined()
    expect(routeParts({ model: 'gpt-6.2-sol' })).toBeUndefined()
  })
})

describe('advisor effort badge level', () => {
  it('accepts every level the Host may declare', () => {
    // A profile may name any of these for a model, so the badge must not drop
    // the ones a single provider happens not to offer.
    for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
      expect(effortLevelOf(level)).toBe(level)
    }
  })

  it('normalises case and surrounding space', () => {
    expect(effortLevelOf('  HIGH ')).toBe('high')
    expect(effortLevelOf('Max')).toBe('max')
  })

  it('falls back to the middle of the scale for an unknown value', () => {
    // A wrong guess must not read as "maximum", so the fallback is the middle.
    expect(effortLevelOf('turbo')).toBe('high')
  })

  it('reports no level when the route names none', () => {
    expect(effortLevelOf(undefined)).toBeUndefined()
    expect(effortLevelOf('')).toBeUndefined()
    expect(effortLevelOf('   ')).toBeUndefined()
  })
})

describe('advisor row state word', () => {
  // The row and the card must never disagree: an `unavailable` consultation
  // once reported "consulted" on the row while the card said it failed, because
  // the row derived its word from the styling state, which maps every unlisted
  // status to `warning` — the same state `no-concerns` gets.
  const t = (key: string): string => key

  it('reports a consultation that answered as a success', () => {
    expect(stateWord({ status: 'ok' } as never, false, t as never)).toBe('advisorRow.stateOk')
    expect(stateWord({ status: 'no-concerns' } as never, false, t as never)).toBe('advisorRow.stateOk')
    // Truncated advice is still advice.
    expect(stateWord({ status: 'truncated' } as never, false, t as never)).toBe('advisorRow.stateOk')
  })

  it('reports every status that produced no advice as a failure', () => {
    for (const status of ['unavailable', 'disabled', 'rejected', 'timed-out', 'cancelled', 'context-overflow']) {
      expect(stateWord({ status } as never, false, t as never)).toBe('advisorRow.stateFailed')
    }
  })

  it('reports the call as running while it is out, whatever the stored value', () => {
    expect(stateWord(undefined, true, t as never)).toBe('advisorRow.stateRunning')
    expect(stateWord({ status: 'unavailable' } as never, true, t as never)).toBe('advisorRow.stateRunning')
  })

  it('reports a missing value as a failure once the call is over', () => {
    expect(stateWord(undefined, false, t as never)).toBe('advisorRow.stateFailed')
  })
})
