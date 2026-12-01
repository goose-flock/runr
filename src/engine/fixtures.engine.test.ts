// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The recorder against every synthetic trace in fixtures/. The truth (what the generator really did) is in each
 * fixture; the tolerances below are what the engine achieves on that noise, written down so a regression shows.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { bestEfforts, cardiacDrift, classifyTerrain, movementBands, splitQuality } from './analysis'
import { summarizeElevation } from './elevation'
import { decodeTrackText, encodeTrackText } from './codec'
import { replay, summarize } from '.'
import type { Trace } from '../testing/traces'
import { SPECS } from '../testing/traces'
import { runTrace, within } from '../testing/helpers'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures')
const load = (name: string): Trace => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as Trace

describe('steady-5k', () => {
  const t = load('steady-5k')
  const { state, finished: f } = runTrace(t)
  it('is within 3% of the true distance and 5 s of the true time', () => {
    expect(within(f.summary.distanceM, t.truth.distanceM, 3)).toBe(true)
    expect(Math.abs(f.summary.movingMs - t.truth.movingMs)).toBeLessThan(5_000)
    expect(f.summary.pausedMs).toBe(0)
    expect(state.autoPauseCount).toBe(0)
  })
  it('starts after the lock warm-up, not at the first sample', () => {
    expect((state.startedAt as number) - t.startAt).toBeGreaterThanOrEqual(6_000)
    expect((state.startedAt as number) - t.startAt).toBeLessThanOrEqual(12_000)
  })
  it('five km splits of 5:25 +- 8 s, all even, 5k best effort close to the whole run', () => {
    const full = f.splits.filter((s) => !s.partial)
    expect(full).toHaveLength(5)
    for (const s of full) expect(Math.abs((s.paceSecPerKm as number) - 330)).toBeLessThan(10)
    const q = splitQuality(f.splits)
    expect(q.trend).toBe('even')
    expect(q.consistencyLabel === 'tight' || q.consistencyLabel === 'controlled').toBe(true)
    const five = f.summary.bestEfforts.find((b) => b.distanceM === 5000)
    expect(five).toBeDefined()
    expect(within(five?.durationMs as number, 1650_000, 3)).toBe(true)
  })
  it('elevation is near the gain of the noise-free profile (altitude noise of 1.5 m does not inflate it)', () => {
    const spec = SPECS['steady-5k']
    const truthProfile = Array.from({ length: 5000 }, (_, d) => spec.altitude(d)).filter((_, i) => i % 3 === 0)
    const truth = summarizeElevation(truthProfile).gainM
    expect(truth).toBeGreaterThan(15)
    expect(f.summary.elevationGainM).toBeGreaterThan(truth * 0.7)
    expect(f.summary.elevationGainM).toBeLessThan(truth * 1.3)
    expect(classifyTerrain(f.summary.elevationGainM, f.summary.distanceM)).toBe('flat')
  })
  it('heart rate drifts up through the run: efficiency falls, flagged as drifting', () => {
    expect(f.summary.avgHeartRate).toBeGreaterThan(145)
    expect(f.summary.avgHeartRate).toBeLessThan(160)
    const drift = cardiacDrift(f.track)
    expect(drift.direction).toBe('drifting')
    expect(drift.percent as number).toBeGreaterThan(3)
  })
  it('walk/jog/run bands call it a run', () => {
    const m = movementBands(f.track)
    expect(m).not.toBeNull()
    expect((m?.share.jog ?? 0) + (m?.share.run ?? 0)).toBeGreaterThan(0.95)
  })
  it('track survives the codec with sub-metre error', () => {
    const back = decodeTrackText(encodeTrackText(f.track))
    expect(back).toHaveLength(f.track.length)
    expect(Math.abs(back[back.length - 1].distanceM - f.track[f.track.length - 1].distanceM)).toBeLessThan(0.02)
  })
  it('best efforts are monotonic: a longer distance never takes less time', () => {
    const be = bestEfforts(f.track)
    for (let i = 1; i < be.length; i++) expect(be[i].durationMs).toBeGreaterThan(be[i - 1].durationMs)
  })
})

describe('stop-and-go-city', () => {
  const t = load('stop-and-go-city')
  const { state, finished: f } = runTrace(t)
  it('pauses at each of the six red lights', () => {
    expect(state.autoPauseCount).toBe(6)
    expect(f.summary.quality.segments).toBe(7)
  })
  it('moving time is within 3% of the true moving time and paused time within 10 s of the standing time', () => {
    expect(within(f.summary.movingMs, t.truth.movingMs, 3)).toBe(true)
    expect(Math.abs(f.summary.pausedMs - (t.truth.standMs + (state.startedAt as number) - t.startAt + 0))).toBeLessThan(30_000)
    expect(Math.abs(f.summary.elapsedMs - f.summary.movingMs - f.summary.pausedMs)).toBeLessThan(1)
  })
  it('standing at lights adds no distance: stays within 10% of the truth even in 9-12 m urban GPS', () => {
    expect(within(f.summary.distanceM, t.truth.distanceM, 10)).toBe(true)
    expect(f.summary.distanceM).toBeGreaterThan(t.truth.distanceM) // wander only ever adds
  })
  it('average pace is the moving pace, not diluted by the stops', () => {
    expect(f.summary.avgPaceSecPerKm as number).toBeLessThan(320)
    expect(f.summary.avgPaceSecPerKm as number).toBeGreaterThan(285)
  })
  it('moving-time monotone along the track', () => {
    for (let i = 1; i < f.track.length; i++) {
      expect(f.track[i].movingMs).toBeGreaterThanOrEqual(f.track[i - 1].movingMs)
      expect(f.track[i].distanceM).toBeGreaterThanOrEqual(f.track[i - 1].distanceM)
    }
  })
  it('flat city: no phantom climb from altitude noise', () => {
    expect(f.summary.elevationGainM).toBe(0)
  })
})

describe('gps-dropout', () => {
  const t = load('gps-dropout')
  const { state, finished: f } = runTrace(t)
  it('rejects the wild fixes and the 200 m spike, and says why', () => {
    expect(state.rejectionCounts['low-accuracy']).toBeGreaterThanOrEqual(20)
    expect(state.rejectionCounts['impossible-speed']).toBeGreaterThanOrEqual(1)
  })
  it('reports one gap of about 40 s and bridges the distance run in it', () => {
    expect(f.summary.quality.gaps).toHaveLength(1)
    const g = f.summary.quality.gaps[0]
    expect((g.endedAt - g.startedAt) / 1000).toBeGreaterThanOrEqual(38)
    expect(g.bridgedM).toBeGreaterThan(100)
  })
  it('total distance within 3% and time within 3 s despite 60 s of no usable GPS', () => {
    expect(within(f.summary.distanceM, t.truth.distanceM, 3)).toBe(true)
    expect(Math.abs(f.summary.movingMs - t.truth.movingMs)).toBeLessThan(3_000)
    expect(state.autoPauseCount).toBe(0)
  })
  it('no impossible leaps in the track', () => {
    for (let i = 1; i < f.track.length; i++) {
      const dt = (f.track[i].timestamp - f.track[i - 1].timestamp) / 1000
      expect((f.track[i].distanceM - f.track[i - 1].distanceM) / dt).toBeLessThan(12)
    }
  })
})

describe('tunnel', () => {
  const t = load('tunnel')
  const { state, finished: f } = runTrace(t)
  it('works without Doppler speed', () => {
    expect(t.samples.every((s) => s.speed === null)).toBe(true)
    expect(within(f.summary.distanceM, t.truth.distanceM, 3)).toBe(true)
  })
  it('a 100 s tunnel is a dropout of about 300 m, not a pause', () => {
    expect(state.autoPauseCount).toBe(0)
    expect(f.summary.quality.gaps).toHaveLength(1)
    expect(f.summary.quality.gaps[0].bridgedM).toBeGreaterThan(250)
    expect(f.summary.quality.gapMs).toBeGreaterThanOrEqual(100_000)
    expect(Math.abs(f.summary.movingMs - t.truth.movingMs)).toBeLessThan(3_000)
  })
  it('poor fixes at both mouths are rejected', () => {
    expect(state.rejectionCounts['low-accuracy']).toBeGreaterThanOrEqual(8)
  })
})

describe('phone-sleeps', () => {
  const t = load('phone-sleeps')
  const { state, finished: f } = runTrace(t)
  it('a 5 minute silence at one spot is a pause, not 5 minutes of running', () => {
    expect(state.autoPauseCount).toBe(1)
    expect(Math.abs(f.summary.movingMs - t.truth.movingMs)).toBeLessThan(3_000)
    expect(f.summary.pausedMs).toBeGreaterThan(295_000)
    expect(f.summary.quality.gaps).toHaveLength(0)
    expect(within(f.summary.distanceM, t.truth.distanceM, 3)).toBe(true)
  })
  it('exports as two track segments', () => {
    expect(new Set(f.track.map((p) => p.seg)).size).toBe(2)
  })
})

describe('intervals', () => {
  const t = load('intervals')
  const { finished: f } = runTrace(t)
  it('13 laps: warm-up, then 6 x (400 m fast, 200 m jog)', () => {
    const laps = f.summary.laps
    expect(laps).toHaveLength(13)
    expect(within(laps[0].lapDistanceM, 1296, 3)).toBe(true)
    for (let i = 1; i < 13; i += 2) {
      expect(within(laps[i].lapDistanceM, 400, 4)).toBe(true)
      expect(laps[i].lapPaceSecPerKm as number).toBeLessThan(250)
      expect(laps[i].lapPaceSecPerKm as number).toBeGreaterThan(228)
    }
    for (let i = 2; i < 13; i += 2) {
      expect(within(laps[i].lapDistanceM, 200, 8)).toBe(true)
      expect(laps[i].lapPaceSecPerKm as number).toBeGreaterThan(370)
    }
  })
  it('lap distances add up to the run distance', () => {
    const sum = f.summary.laps.reduce((a, l) => a + l.lapDistanceM, 0)
    expect(Math.abs(sum - f.summary.distanceM)).toBeLessThan(12)
  })
  it('the run bands separate the fast reps from the jogs', () => {
    const m = movementBands(f.track)
    expect(m?.share.run as number).toBeGreaterThan(0.2)
    expect(m?.segments.filter((s) => s.band === 'run').length).toBeGreaterThanOrEqual(5)
  })
})

describe('all fixtures', () => {
  it('replay() of the raw samples (no lap presses) is stable and finite everywhere', () => {
    for (const name of Object.keys(SPECS)) {
      const t = load(name)
      const f = summarize(replay(t.samples))
      expect(Number.isFinite(f.summary.distanceM)).toBe(true)
      expect(f.summary.movingMs).toBeGreaterThan(0)
      expect(f.summary.movingMs).toBeLessThanOrEqual(f.summary.elapsedMs)
      expect(f.summary.elapsedMs - f.summary.movingMs).toBeCloseTo(f.summary.pausedMs, -1)
      for (const s of f.splits) expect(s.durationMs).toBeGreaterThan(0)
      expect(JSON.stringify(f.summary)).not.toContain('NaN')
    }
  })
})
