// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunRow } from '../../data/repo/run'
import { recordCells, rowFigures, rowLabel, sourceTag, thumbKind, weekKm, type PersonalBests } from './logic'

const TZ = 120
const at = (y: number, m: number, d: number, h = 9) => Date.UTC(y, m - 1, d, h) - TZ * 60_000
const NOW = at(2026, 11, 22, 12)

const row = (over: Partial<RunRow>): RunRow => ({
  id: 'run_1',
  source: 'recorded',
  startedAt: at(2026, 11, 22, 9),
  endedAt: 0,
  elapsedMs: 0,
  movingMs: 6_609_000,
  distanceM: 16_120,
  avgPaceSecPerKm: 410,
  hasTrack: true,
  reportState: 'pending',
  nibblState: 'none',
  updatedAt: 0,
  ...over,
})

describe('row labels', () => {
  it('day, then the run name', () => {
    expect(rowLabel(row({ name: 'Long run' }), TZ)).toBe('SUN 22 NOV · Long run')
  })

  it('an unnamed run gets its time-of-day name', () => {
    expect(rowLabel(row({ name: undefined }), TZ)).toBe('SUN 22 NOV · Morning run')
  })

  it('imports, hand entries and time-only runs carry a source tag', () => {
    expect(rowLabel(row({ name: 'Run', source: 'gpx' }), TZ)).toBe('SUN 22 NOV · Run · GPX')
    expect(sourceTag('tcx')).toBe('TCX')
    expect(sourceTag('fit')).toBe('FIT')
    expect(sourceTag('manual')).toBe('BY HAND')
    expect(sourceTag('timed')).toBe('TIME ONLY')
    expect(sourceTag('recorded')).toBeNull()
  })
})

describe('row figures', () => {
  it('distance and pace', () => {
    expect(rowFigures(row({}), 'km')).toEqual([
      { value: '16.12', unit: 'KM' },
      { value: '6:50', unit: '/KM' },
    ])
  })

  it('miles', () => {
    expect(rowFigures(row({ distanceM: 1609.344, avgPaceSecPerKm: 300 }), 'mi')).toEqual([
      { value: '1.00', unit: 'MI' },
      { value: '8:03', unit: '/MI' },
    ])
  })

  it('a time-only run with no distance shows its time', () => {
    expect(rowFigures(row({ source: 'timed', distanceM: 0, movingMs: 1_862_000, avgPaceSecPerKm: undefined }), 'km')).toEqual([{ value: '31:02' }])
  })

  it('no pace is the empty form', () => {
    expect(rowFigures(row({ avgPaceSecPerKm: undefined }), 'km')[1].value).toBe('–:––')
  })

  it('the week total has one decimal', () => {
    expect(weekKm(34_800, 'km')).toBe('34.8')
    expect(weekKm(34_800, 'mi')).toBe('21.6')
  })
})

describe('records row', () => {
  const pb = (over: Partial<PersonalBests> = {}): PersonalBests => ({
    efforts: [
      { distanceM: 1000, durationMs: 330_000, runId: 'r1k', startedAt: at(2026, 10, 2) },
      { distanceM: 5000, durationMs: 1_812_000, runId: 'r5k', startedAt: at(2026, 10, 20) },
      { distanceM: 10000, durationMs: 3_820_000, runId: 'r10k', startedAt: at(2026, 11, 1) },
    ],
    longest: { runId: 'rlong', distanceM: 16_120, startedAt: at(2026, 11, 22) },
    ...over,
  })

  it('fastest 1 km, 5 km, 10 km and longest, in that order, from runs.personalBests()', () => {
    const cells = recordCells(pb(), NOW, 'km')!
    expect(cells.map((c) => c.key)).toEqual(['1k', '5k', '10k', 'longest'])
    expect(cells[0].figure).toEqual({ value: '5:30' })
    expect(cells[1].figure).toEqual({ value: '30:12' })
    expect(cells[2].figure).toEqual({ value: '1:03:40' })
    expect(cells[3].figure).toEqual({ value: '16.12', unit: 'KM' })
    expect(cells.map((c) => c.runId)).toEqual(['r1k', 'r5k', 'r10k', 'rlong'])
  })

  it('a mile record is listed between 1 km and 5 km', () => {
    const cells = recordCells(pb({ efforts: [{ distanceM: 1609.344, durationMs: 540_000, runId: 'rmi', startedAt: at(2026, 10, 2) }] }), NOW, 'km')!
    expect(cells.map((c) => c.key)).toEqual(['1mi', 'longest'])
    expect(cells[0].label).toBe('1 MI')
    expect(cells[0].figure).toEqual({ value: '9:00' })
  })

  it('a record set in the last 7 days is NEW, an older one is not', () => {
    const cells = recordCells(pb(), NOW, 'km')!
    expect(cells.map((c) => c.isNew)).toEqual([false, false, false, true])
    expect(cells[3].label).toBe('LONGEST · NEW')
    expect(cells[1].label).toBe('5 KM')
  })

  it('exactly 7 days is still new, 8 days is not', () => {
    expect(recordCells(pb({ longest: { runId: 'r', distanceM: 12000, startedAt: NOW - 7 * 86_400_000 } }), NOW, 'km')!.at(-1)!.isNew).toBe(true)
    expect(recordCells(pb({ longest: { runId: 'r', distanceM: 12000, startedAt: NOW - 8 * 86_400_000 } }), NOW, 'km')!.at(-1)!.isNew).toBe(false)
  })

  it('the longest run is in the runner\'s unit', () => {
    const cells = recordCells(pb(), NOW, 'mi')!
    expect(cells[cells.length - 1].figure).toEqual({ value: '10.02', unit: 'MI' })
  })

  it('absent until there is a record; missing ones are left out, never a dash', () => {
    expect(recordCells({ efforts: [], longest: null }, NOW, 'km')).toBeNull()
    expect(recordCells({ efforts: [], longest: { runId: 'r', distanceM: 800, startedAt: NOW } }, NOW, 'km')).toBeNull()
    const some = recordCells(pb({ efforts: [] }), NOW, 'km')!
    expect(some.map((c) => c.key)).toEqual(['longest'])
  })
})

describe('row thumbnail slot', () => {
  it('draws the line for a track of 1 km or more, a stub for a short run with the zone on, a stub without a track', () => {
    expect(thumbKind({ hasTrack: true, distanceM: 5000 }, 200)).toBe('line')
    expect(thumbKind({ hasTrack: true, distanceM: 200 }, 200)).toBe('stub')
    expect(thumbKind({ hasTrack: true, distanceM: 200 }, 0)).toBe('line')
    expect(thumbKind({ hasTrack: false, distanceM: 0 }, 200)).toBe('stub')
  })
})
