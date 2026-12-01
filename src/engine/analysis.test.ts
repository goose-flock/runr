// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bestEfforts, cardiacDrift, classifyTerrain, movementBands, splitQuality } from './analysis'
import { readiness, weekTotals, type RunLoad } from './readiness'
import type { Split, TrackPoint } from './types'

/** Perfect track: constant speed, 1 Hz. */
function track(seconds: number, speed: number, o: { hr?: (i: number) => number | null; from?: number; baseD?: number; baseM?: number; seg?: number } = {}): TrackPoint[] {
  return Array.from({ length: seconds + 1 }, (_, i) => ({
    timestamp: 1_000_000 + ((o.from ?? 0) + i) * 1000,
    lat: 0.5,
    lon: 0.5,
    accuracy: 5,
    altitude: null,
    distanceM: (o.baseD ?? 0) + speed * i,
    movingMs: (o.baseM ?? 0) + i * 1000,
    seg: o.seg ?? 0,
    heartRate: o.hr ? o.hr(i) : null,
    cadence: null,
  }))
}

const split = (index: number, pace: number, partial = false): Split => ({
  index, distanceM: 1000, durationMs: pace * 1000, paceSecPerKm: pace, endMovingMs: index * pace * 1000, endDistanceM: index * 1000, partial,
})

describe('bestEfforts', () => {
  it('constant 4 m/s: 1 km in 250 s, 5 km in 1250 s, none for distances not run', () => {
    const be = bestEfforts(track(1300, 4))
    expect(be.find((b) => b.distanceM === 1000)?.durationMs).toBeCloseTo(250_000, -2)
    expect(be.find((b) => b.distanceM === 5000)?.durationMs).toBeCloseTo(1_250_000, -2)
    expect(be.find((b) => b.distanceM === 10000)).toBeUndefined()
  })
  it('finds the fast kilometre hidden inside a slow run', () => {
    const slow1 = track(600, 3) // 1800 m
    const fast = track(200, 5, { from: 600, baseD: 1800, baseM: 600_000 }) // 1000 m at 200 s
    const slow2 = track(600, 3, { from: 800, baseD: 2800, baseM: 800_000 })
    const be = bestEfforts([...slow1, ...fast.slice(1), ...slow2.slice(1)])
    const k = be.find((b) => b.distanceM === 1000)
    expect(k?.durationMs).toBeCloseTo(200_000, -3)
    expect(k?.startDistanceM).toBeCloseTo(1800, -1)
  })
  it('uses moving time, so a pause in the middle does not slow the effort', () => {
    const a = track(300, 4)
    const b = track(300, 4, { from: 900, baseD: 1200, baseM: 300_000 }) // 10 minute pause, same moving clock
    const be = bestEfforts([...a, ...b.slice(1)])
    expect(be.find((x) => x.distanceM === 1000)?.durationMs).toBeCloseTo(250_000, -2)
  })
  it('too short or empty', () => {
    expect(bestEfforts([])).toEqual([])
    expect(bestEfforts(track(100, 3))).toEqual([])
  })
})

describe('splitQuality', () => {
  it('negative split: second half faster by more than 8 s/km', () => {
    const q = splitQuality([split(1, 330), split(2, 325), split(3, 310), split(4, 305)])
    expect(q.trend).toBe('negative')
    expect(q.deltaSecPerKm as number).toBeLessThan(-8)
  })
  it('positive split', () => {
    expect(splitQuality([split(1, 300), split(2, 305), split(3, 330), split(4, 340)]).trend).toBe('positive')
  })
  it('even and tight', () => {
    const q = splitQuality([split(1, 300), split(2, 302), split(3, 299), split(4, 301)])
    expect(q.trend).toBe('even')
    expect(q.consistencyLabel).toBe('tight')
  })
  it('choppy when splits swing by tens of seconds', () => {
    expect(splitQuality([split(1, 270), split(2, 340), split(3, 280), split(4, 350)]).consistencyLabel).toBe('choppy')
  })
  it('ignores the partial split and says so when there is nothing to compare', () => {
    expect(splitQuality([split(1, 300), split(2, 400, true)]).trend).toBe('single-block')
    expect(splitQuality([]).consistencyLabel).toBe('insufficient-data')
  })
})

describe('cardiacDrift', () => {
  it('steady heart rate at steady pace is stable', () => {
    const d = cardiacDrift(track(1200, 3, { hr: () => 150 }))
    expect(d.direction).toBe('stable')
    expect(Math.abs(d.percent as number)).toBeLessThan(1)
  })
  it('heart rate climbing 10% at the same pace is drift', () => {
    const d = cardiacDrift(track(1200, 3, { hr: (i) => 145 + (i / 1200) * 20 }))
    expect(d.direction).toBe('drifting')
    expect(d.percent as number).toBeGreaterThan(5)
  })
  it('no heart-rate data is reported as insufficient, not as stable', () => {
    expect(cardiacDrift(track(1200, 3)).direction).toBe('insufficient-data')
    expect(cardiacDrift(track(1200, 3, { hr: (i) => (i < 5 ? 150 : null) })).direction).toBe('insufficient-data')
  })
})

describe('movementBands', () => {
  it('classifies 5 km/h walk, 8 km/h jog and 12 km/h run as three segments', () => {
    const walk = track(120, 1.39)
    const jog = track(120, 2.22, { from: 120, baseD: 120 * 1.39, baseM: 120_000 })
    const run = track(120, 3.33, { from: 240, baseD: 120 * 1.39 + 120 * 2.22, baseM: 240_000 })
    const m = movementBands([...walk, ...jog.slice(1), ...run.slice(1)])
    expect(m?.segments.map((s) => s.band)).toEqual(['walk', 'jog', 'run'])
    expect(m?.share.walk as number).toBeGreaterThan(0.1)
    const total = (m?.share.walk ?? 0) + (m?.share.jog ?? 0) + (m?.share.run ?? 0)
    expect(total).toBeCloseTo(1, 5)
  })
  it('does not join legs across a pause (different seg)', () => {
    const a = track(60, 3)
    const b = track(60, 3, { from: 600, baseD: 180 + 500, baseM: 60_000, seg: 1 })
    const m = movementBands([...a, ...b])
    expect(m?.segments.reduce((s, x) => s + x.distanceM, 0)).toBeCloseTo(360, 0)
  })
  it('null for an empty or single-point track', () => {
    expect(movementBands([])).toBeNull()
    expect(movementBands(track(0, 3))).toBeNull()
  })
})

describe('terrain', () => {
  it('under 8 m/km flat, under 20 rolling, else hilly', () => {
    expect(classifyTerrain(30, 5000)).toBe('flat')
    expect(classifyTerrain(60, 5000)).toBe('rolling')
    expect(classifyTerrain(150, 5000)).toBe('hilly')
    expect(classifyTerrain(10, 0)).toBeNull()
  })
})

describe('readiness', () => {
  const DAY = 86_400_000
  const now = Date.UTC(2026, 10, 6, 12)
  const run = (daysAgo: number, km: number, rpe?: number): RunLoad => ({ startedAt: now - daysAgo * DAY, distanceM: km * 1000, movingMs: km * 330_000, rpe })
  it('no history', () => {
    expect(readiness([], now).state).toBe('no-history')
  })
  it('steady: this week about like the last four', () => {
    const runs = [run(1, 8), run(4, 8), ...[8, 11, 15, 18, 22, 25, 29, 32].map((d) => run(d, 8))]
    const r = readiness(runs, now)
    expect(r.state).toBe('steady')
    expect(r.ratio as number).toBeCloseTo(1, 1)
  })
  it('spike: double the usual week', () => {
    const runs = [run(1, 20), run(3, 20), ...[8, 15, 22, 29].map((d) => run(d, 15))]
    expect(readiness(runs, now).state).toBe('spike')
  })
  it('recover: a hard run (RPE 9) yesterday', () => {
    expect(readiness([run(1, 10, 9), ...[8, 15, 22].map((d) => run(d, 10))], now).state).toBe('recover')
  })
  it('detrained after two idle weeks', () => {
    expect(readiness([run(20, 10), run(27, 10)], now).state).toBe('detrained')
  })
  it('ignores runs in the future', () => {
    expect(readiness([run(-2, 10)], now).state).toBe('no-history')
  })
  it('weekTotals: Monday-based weeks in the device zone', () => {
    const wed = Date.UTC(2026, 10, 4, 10) // Wed 2026-11-04
    const loads: RunLoad[] = [
      { startedAt: Date.UTC(2026, 10, 2, 7), distanceM: 5000, movingMs: 1 }, // Mon
      { startedAt: Date.UTC(2026, 10, 3, 7), distanceM: 6000, movingMs: 1 }, // Tue
      { startedAt: Date.UTC(2026, 10, 3, 18), distanceM: 3000, movingMs: 1 }, // Tue again
      { startedAt: Date.UTC(2026, 9, 31, 7), distanceM: 9999, movingMs: 1 }, // Sat before
    ]
    const w = weekTotals(loads, wed)
    expect(w.distanceM).toBe(14_000)
    expect(w.runs).toBe(3)
    expect(w.activeDays).toBe(2)
    expect(w.weekStart).toBe(Date.UTC(2026, 10, 2))
    // At UTC+2 the Sunday-night run of the previous week stays in the previous week
    const sunLate = { startedAt: Date.UTC(2026, 10, 1, 23, 30), distanceM: 1000, movingMs: 1 } // Mon 01:30 local at +2
    expect(weekTotals([sunLate], wed, 120).runs).toBe(1)
    expect(weekTotals([sunLate], wed, 0).runs).toBe(0)
  })
})
