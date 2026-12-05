// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { Split } from '../../engine/types'
import { fmtDayMonth, nextTimeLines, NOT_MEDICAL_LINE, parseDistance, pickRecord, PROFESSIONAL_LINE, splitRows, type Bests } from './logic'

const D = (day: number) => Date.UTC(2026, 10, day, 8, 0)
const none: Bests = { efforts: [], longest: null }

describe('pickRecord', () => {
  const before: Bests = {
    efforts: [
      { distanceM: 1000, durationMs: 380_000, runId: 'a', startedAt: D(10) },
      { distanceM: 5000, durationMs: 1_700_000, runId: 'a', startedAt: D(10) },
    ],
    longest: { runId: 'b', distanceM: 14_000, startedAt: D(15) },
  }
  it('the longest run beats the previous one, with its date', () => {
    const after: Bests = { ...before, longest: { runId: 'new', distanceM: 16_120, startedAt: D(22) } }
    expect(pickRecord(before, after, 'new', 'km', 0)).toBe('Longest run. Beats 14.00 km (15 Nov).')
  })
  it('the longest wins over a faster 5 km', () => {
    const after: Bests = { efforts: [{ distanceM: 5000, durationMs: 1_631_000, runId: 'new', startedAt: D(22) }], longest: { runId: 'new', distanceM: 16_120, startedAt: D(22) } }
    expect(pickRecord(before, after, 'new', 'km', 0)).toMatch(/^Longest run/)
  })
  it('then 10 km, 5 km, 1 km: "Fastest 5 km yet. 27:11."', () => {
    const after: Bests = { efforts: [{ distanceM: 5000, durationMs: 1_631_000, runId: 'new', startedAt: D(22) }, { distanceM: 1000, durationMs: 370_000, runId: 'new', startedAt: D(22) }], longest: before.longest }
    expect(pickRecord(before, after, 'new', 'km', 0)).toBe('Fastest 5 km yet. 27:11.')
  })
  it('1 km when it is the only one', () => {
    const after: Bests = { efforts: [{ distanceM: 1000, durationMs: 370_000, runId: 'new', startedAt: D(22) }], longest: before.longest }
    expect(pickRecord(before, after, 'new', 'km', 0)).toBe('Fastest 1 km yet. 6:10.')
  })
  it('no record: a slower run, a record held by another run, or a first run with nothing to beat', () => {
    expect(pickRecord(before, before, 'new', 'km', 0)).toBeNull()
    const after: Bests = { efforts: [{ distanceM: 5000, durationMs: 1_800_000, runId: 'new', startedAt: D(22) }], longest: { runId: 'new', distanceM: 5000, startedAt: D(22) } }
    expect(pickRecord(before, after, 'new', 'km', 0)).toBeNull()
    expect(pickRecord(none, after, 'new', 'km', 0)).toBeNull()
  })
  it('miles for the longest run', () => {
    const after: Bests = { ...before, longest: { runId: 'new', distanceM: 16_120, startedAt: D(22) } }
    expect(pickRecord(before, after, 'new', 'mi', 0)).toBe('Longest run. Beats 8.70 mi (15 Nov).')
  })
  it('a day and month in the device zone', () => {
    expect(fmtDayMonth(Date.UTC(2026, 10, 15, 23, 30), 0)).toBe('15 Nov')
    expect(fmtDayMonth(Date.UTC(2026, 10, 15, 23, 30), 120)).toBe('16 Nov')
  })
})

describe('nextTimeLines', () => {
  it('the Finish sentences', () => {
    expect(nextTimeLines(null, true)).toEqual([{ text: 'Send this run to Repr with the button below.', tone: 'ink', size: 'body' }])
    expect(nextTimeLines('right', true)[0].text).toBe("Send it to Repr and its coach gets this run and how it felt.")
    expect(nextTimeLines('too_easy', true)[0].text).toBe("Send it to Repr and its coach gets this run and how it felt.")
    expect(nextTimeLines('too_hard', true)[0].text).toBe("Too hard: send it to Repr and its coach holds next week's running instead of adding to it.")
  })
  it('pain: three lines, the professional line and the disclaimer', () => {
    expect(nextTimeLines('pain', true)).toEqual([
      { text: "Sorry that hurt. Send it to Repr and its coach holds next week's running instead of adding to it.", tone: 'ink', size: 'body' },
      { text: PROFESSIONAL_LINE, tone: 'ink2', size: 'body' },
      { text: NOT_MEDICAL_LINE, tone: 'ink3', size: 'small' },
    ])
    expect(PROFESSIONAL_LINE).toBe("If it still hurts when you aren't running, see a professional.")
    expect(NOT_MEDICAL_LINE).toBe('Runr is a running log, not medical advice.')
  })
  it('reporting off: only the pain lines, else nothing', () => {
    expect(nextTimeLines(null, false)).toEqual([])
    expect(nextTimeLines('too_hard', false)).toEqual([])
    const pain = nextTimeLines('pain', false)
    expect(pain.map((l) => l.text)).toEqual(['Sorry that hurt.', PROFESSIONAL_LINE, NOT_MEDICAL_LINE])
    expect(pain.some((l) => /Repr/.test(l.text))).toBe(false)
  })
  it('runr is speaking: never flock orange (no tone but ink)', () => {
    for (const f of [null, 'right', 'too_hard', 'pain'] as const) for (const l of nextTimeLines(f, true)) expect(['ink', 'ink2', 'ink3']).toContain(l.tone)
  })
})

describe('splitRows', () => {
  const sp = (index: number, paceSecPerKm: number, partial = false, distanceM = 1000): Split => ({
    index,
    distanceM,
    durationMs: (paceSecPerKm * distanceM),
    paceSecPerKm,
    endMovingMs: 0,
    endDistanceM: 0,
    partial,
  })
  it('longer bar is a faster split, the fastest marked', () => {
    const rows = splitRows([sp(1, 412), sp(2, 398), sp(3, 410), sp(4, 440)], 'km')
    expect(rows.map((r) => r.label)).toEqual(['KM 1', 'KM 2', 'KM 3', 'KM 4'])
    expect(rows.map((r) => r.pace)).toEqual(['6:52', '6:38', '6:50', '7:20'])
    expect(rows[1].bar).toBe(1)
    expect(rows[1].fastest).toBe(true)
    expect(rows.filter((r) => r.fastest)).toHaveLength(1)
    expect(rows[0].bar).toBeGreaterThan(rows[3].bar)
  })
  it('the partial split shows its distance and is never the fastest', () => {
    const rows = splitRows([sp(1, 412), sp(2, 420), sp(3, 300, true, 420)], 'km')
    expect(rows[2].label).toBe('KM 3 · 0.42 km')
    expect(rows[2].partial).toBe(true)
    expect(rows[2].fastest).toBe(false)
    expect(rows[0].fastest).toBe(true)
  })
  it('one split has no fastest', () => {
    expect(splitRows([sp(1, 412)], 'km')[0].fastest).toBe(false)
  })
  it('miles', () => {
    expect(splitRows([sp(1, 400)], 'mi')[0]).toMatchObject({ label: 'MI 1', pace: '10:44' })
  })
  it('a split without pace keeps the minimum bar', () => {
    const rows = splitRows([{ ...sp(1, 412), paceSecPerKm: null }, sp(2, 400)], 'km')
    expect(rows[0].bar).toBe(0.35)
    expect(rows[0].pace).toBe('–:––')
  })
})

describe('parseDistance (the distance added to a time-only run)', () => {
  it('km, comma decimals and miles', () => {
    expect(parseDistance('5', 'km')).toBe(5000)
    expect(parseDistance('5.25', 'km')).toBe(5250)
    expect(parseDistance('5,2', 'km')).toBe(5200)
    expect(parseDistance('3', 'mi')).toBe(4828)
  })
  it('nothing for zero, negative, text or 300 and up', () => {
    for (const t of ['', '0', '-1', 'abc', '300', '1e9']) expect(parseDistance(t, 'km')).toBeNull()
    expect(parseDistance('299.9', 'km')).toBe(299_900)
  })
})
