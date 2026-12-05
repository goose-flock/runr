// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { finishedFixture } from '../../data/__tests__/helpers'
import { splitQuality } from '../../engine/analysis'
import type { RunSummary } from '../../engine/summary'
import type { Split, TrackPoint } from '../../engine/types'
import { effortRows, energyLine, exportFileName, climbLine, gpsLine, lapRows, reprRow, shoeLine, sourceLine, splitSentence, splitsModel, terrainWord } from './logic'

const base = finishedFixture('steady-5k')
const summary = (over: Partial<RunSummary> = {}, quality: Partial<RunSummary['quality']> = {}): RunSummary => ({
  ...base.summary,
  ...over,
  quality: { ...base.summary.quality, acceptedFixes: 100, gaps: [], autoPauses: 0, ...quality },
})
const T0 = 1_700_000_000_000
const track = (): TrackPoint[] =>
  Array.from({ length: 1001 }, (_, i) => ({ timestamp: T0 + i * 1000, lat: 0.5, lon: 0.5, accuracy: 5, altitude: null, distanceM: i * 10, movingMs: i * 1000, seg: 0, heartRate: null, cadence: null }))

describe('gps line', () => {
  it('Clean with no gaps and no auto-pauses', () => {
    expect(gpsLine(summary(), track(), 'recorded', 'km')).toBe('Clean')
  })

  it('one filled gap says how long and where', () => {
    // 600 s in at 10 m/s is 6 km
    const s = summary({}, { gaps: [{ startedAt: T0 + 600_000, endedAt: T0 + 638_000, bridgedM: 300 }] })
    expect(gpsLine(s, track(), 'recorded', 'km')).toBe('Good, one gap filled (0:38 at km 6)')
  })

  it('auto-pauses and the time they took', () => {
    expect(gpsLine(summary({ pausedMs: 116_000 }, { autoPauses: 3 }), track(), 'recorded', 'km')).toBe('3 auto-pauses, 1:56 paused')
    expect(gpsLine(summary({ pausedMs: 0 }, { autoPauses: 1 }), track(), 'recorded', 'km')).toBe('1 auto-pause')
  })

  it('both, and several gaps', () => {
    const s = summary({ pausedMs: 60_000 }, {
      autoPauses: 2,
      gaps: [
        { startedAt: T0 + 100_000, endedAt: T0 + 112_000, bridgedM: 1 },
        { startedAt: T0 + 400_000, endedAt: T0 + 420_000, bridgedM: 1 },
      ],
    })
    expect(gpsLine(s, track(), 'recorded', 'km')).toBe('Good, 2 gaps filled (0:12 at km 1, 0:20 at km 4) · 2 auto-pauses, 1:00 paused')
  })

  it('a gap under 1 km is placed with a decimal, and miles say mi', () => {
    const s = summary({}, { gaps: [{ startedAt: T0 + 30_000, endedAt: T0 + 40_000, bridgedM: 1 }] })
    expect(gpsLine(s, track(), 'recorded', 'km')).toContain('at km 0.3')
    expect(gpsLine(summary({}, { gaps: [{ startedAt: T0 + 600_000, endedAt: T0 + 610_000, bridgedM: 1 }] }), track(), 'recorded', 'mi')).toContain('at mi 4')
  })

  it('no GPS row for an import, a hand entry or a run with no fixes', () => {
    expect(gpsLine(summary(), track(), 'gpx', 'km')).toBeNull()
    expect(gpsLine(summary(), track(), 'manual', 'km')).toBeNull()
    expect(gpsLine(summary({}, { acceptedFixes: 0 }), track(), 'recorded', 'km')).toBeNull()
  })
})

describe('facts', () => {
  it('energy, to the nearest 10, with the default weight said', () => {
    expect(energyLine(summary({ caloriesKcal: 1147, calorieUsedDefaultWeight: false }))).toBe('About 1,150 kcal, estimated')
    expect(energyLine(summary({ caloriesKcal: 412, calorieUsedDefaultWeight: true, calorieWeightKg: 70 }))).toBe('About 410 kcal, estimated (70 kg default)')
    expect(energyLine(summary({ caloriesKcal: null }))).toBeNull()
  })

  it('climb: gain, loss, lowest, highest; nothing without elevation', () => {
    expect(climbLine(summary({ elevationGainM: 212, elevationLossM: 208, minAltitudeM: 41, maxAltitudeM: 118 }))).toBe('+212 m · −208 m · low 41 m · high 118 m')
    expect(climbLine(summary({ elevationGainM: 34, elevationLossM: 30, minAltitudeM: null, maxAltitudeM: null }))).toBe('+34 m · −30 m')
    expect(climbLine(summary({ elevationGainM: 0, elevationLossM: 0, minAltitudeM: null, maxAltitudeM: null }))).toBeNull()
    // flat: no "+0 m · −0 m · low 5 m · high 5 m" row, Terrain says Flat
    expect(climbLine(summary({ elevationGainM: 0.2, elevationLossM: 0.3, minAltitudeM: 5, maxAltitudeM: 5 }))).toBeNull()
  })

  it('terrain from climb per km; none without altitude data', () => {
    expect(terrainWord(summary({ distanceM: 10000, elevationGainM: 40, minAltitudeM: 1, maxAltitudeM: 40 }))).toBe('Flat')
    expect(terrainWord(summary({ distanceM: 10000, elevationGainM: 120, minAltitudeM: 1, maxAltitudeM: 40 }))).toBe('Rolling')
    expect(terrainWord(summary({ distanceM: 10000, elevationGainM: 400, minAltitudeM: 1, maxAltitudeM: 40 }))).toBe('Hilly')
    expect(terrainWord(summary({ minAltitudeM: null }))).toBeNull()
  })

  it('shoe: name and the distance on them; None without one', () => {
    expect(shoeLine({ name: 'Nimbus 26', distanceM: 412_300 }, 'km')).toBe('Nimbus 26 · 412 km on them')
    expect(shoeLine({ name: 'Nimbus 26', distanceM: 412_300 }, 'mi')).toBe('Nimbus 26 · 256 mi on them')
    expect(shoeLine(null, 'km')).toBe('None')
  })

  it('source line for imports, hand entries and time-only runs', () => {
    expect(sourceLine('fit')).toBe('Imported from a FIT file')
    expect(sourceLine('gpx')).toBe('Imported from a GPX file')
    expect(sourceLine('manual')).toBe('Entered by hand')
    expect(sourceLine('timed')).toBe('Recorded without GPS')
    expect(sourceLine('recorded')).toBeNull()
  })

  it('export names are dated slugs', () => {
    expect(exportFileName('Long run!', Date.UTC(2026, 10, 22, 7, 50), 120)).toBe('2026-11-22-long-run.gpx')
    expect(exportFileName('???', Date.UTC(2026, 10, 22, 7, 50), 0)).toBe('2026-11-22-run.gpx')
  })
})

describe('Repr row', () => {
  const run = (reportState: 'none' | 'pending' | 'sent', distanceM = 5000, movingMs = 1_500_000) => ({ reportState, distanceM, movingMs })

  it('sent, waiting, and a never-reported run that can be sent', () => {
    expect(reprRow(run('sent'))).toEqual({ kind: 'sent' })
    expect(reprRow(run('pending'))).toEqual({ kind: 'waiting', canSend: true })
    expect(reprRow(run('none'))).toEqual({ kind: 'send', canSend: true })
  })

  it('a time-only run with no distance has nothing to report', () => {
    expect(reprRow(run('none', 0))).toBeNull()
    expect(reprRow(run('pending', 0))).toBeNull()
  })
})

describe('splits', () => {
  const split = (index: number, pace: number | null, o: Partial<Split> = {}): Split => ({
    index,
    distanceM: 1000,
    durationMs: (pace ?? 0) * 1000,
    paceSecPerKm: pace,
    endMovingMs: 0,
    endDistanceM: index * 1000,
    partial: false,
    ...o,
  })

  it('a longer bar is a faster kilometre; the fastest is marked and named', () => {
    const m = splitsModel([split(1, 418), split(2, 414), split(3, 398), split(4, 409)], 1000)
    expect(m.fastest).toBe('Fastest · KM 3 · 6:38')
    expect(m.rows.map((r) => r.fastest)).toEqual([false, false, true, false])
    expect(m.rows[2].bar).toBe(1)
    expect(m.rows[0].bar).toBe(0.4)
    expect(m.rows[1].bar).toBeGreaterThan(m.rows[0].bar)
    expect(m.rows[3].bar).toBeGreaterThan(m.rows[1].bar)
    expect(m.rows[2].pace).toBe('6:38')
  })

  it('even splits get one even bar length; one split names no fastest', () => {
    expect(splitsModel([split(1, 400), split(2, 400)], 1000).rows.map((r) => r.bar)).toEqual([0.8, 0.8])
    expect(splitsModel([split(1, 400)], 1000).fastest).toBeNull()
  })

  it('a faster partial split gets a longer bar than a slower full one', () => {
    const m = splitsModel([split(1, 222), split(2, 209, { partial: true, distanceM: 580 })], 1000)
    expect(m.rows[1].bar).toBeGreaterThan(m.rows[0].bar)
  })

  it('the trailing partial split is labelled by its length and never the fastest', () => {
    const m = splitsModel([split(1, 400), split(2, 410), split(3, 300, { partial: true, distanceM: 120 })], 1000)
    expect(m.rows[2].label).toBe('0.12 km')
    expect(m.rows[2].partial).toBe(true)
    expect(m.fastest).toBe('Fastest · KM 1 · 6:40')
    expect(m.rows[2].fastest).toBe(false)
  })

  it('miles: splits cut in miles say MI', () => {
    const m = splitsModel([split(1, 300, { distanceM: 1609.344 }), split(2, 290, { distanceM: 1609.344 })], 1609.344)
    expect(m.unit).toBe('mi')
    expect(m.fastest).toBe('Fastest · MI 2 · 7:47')
  })

  it('an empty or all-null list does not throw', () => {
    expect(splitsModel([], 1000)).toEqual({ rows: [], unit: 'km', fastest: null })
    expect(splitsModel([split(1, null)], 1000).rows[0].bar).toBe(0.5)
  })

  it('the sentence from splitQuality', () => {
    const neg = splitQuality([split(1, 420), split(2, 418), split(3, 405), split(4, 404)])
    expect(neg.trend).toBe('negative')
    expect(splitSentence(neg, 'km')).toBe('Negative split: the second half was 15 s/km faster.')
    const pos = splitQuality([split(1, 400), split(2, 402), split(3, 420), split(4, 424)])
    expect(splitSentence(pos, 'km')).toBe('Positive split: the second half was 21 s/km slower.')
    const even = splitQuality([split(1, 400), split(2, 402), split(3, 399), split(4, 401)])
    expect(splitSentence(even, 'km')).toBe('Even pacing: both halves within 8 s/km.')
    expect(splitSentence(splitQuality([split(1, 400)]), 'km')).toBeNull()
  })
})

describe('laps and efforts', () => {
  it('lap rows', () => {
    const rows = lapRows([{ index: 1, movingMs: 92_000, distanceM: 400, lapDistanceM: 400, lapDurationMs: 92_000, lapPaceSecPerKm: 230 }], 'km')
    expect(rows).toEqual([{ label: 'Lap 1', value: '0.40 km · 1:32 · 3:50 /km' }])
  })

  it('best efforts in the run, shortest first, named', () => {
    const rows = effortRows([
      { distanceM: 5000, durationMs: 1_631_000, startDistanceM: 0 },
      { distanceM: 1000, durationMs: 318_000, startDistanceM: 3000 },
      { distanceM: 1609.344, durationMs: 512_000, startDistanceM: 3000 },
      { distanceM: 21097.5, durationMs: 7_000_000, startDistanceM: 0 },
    ])
    expect(rows).toEqual([
      { label: '1 KM', value: '5:18' },
      { label: '1 MI', value: '8:32' },
      { label: '5 KM', value: '27:11' },
      { label: 'HALF', value: '1:56:40' },
    ])
  })
})
