/**
 * The advisor row's wait text.
 *
 * The row itself is a React component whose clock cannot be driven from a test
 * without a renderer, so the two decisions worth pinning are pinned as pure
 * functions: how a duration is worded, and that a clock that moves backwards
 * cannot print a negative wait.
 */

import { describe, expect, it } from 'vitest'
import { durationText, secondsSince } from '../src/client/AdvisorToolRow.tsx'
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
