// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bearing, destination, haversine, mean, median, paceSecPerKm, stdev } from './geo'
import { adaptiveMinStep, shouldAccept } from './filter'
import { advanceLock, INITIAL_LOCK, shouldForceLock } from './lock'
import { stepElevation, summarizeElevation, INITIAL_ELEVATION } from './elevation'
import { estimateCaloriesKcal, resolveWeight } from './calories'
import { advanceCadence, cadenceSpm, INITIAL_CADENCE } from './cadence'
import { advanceVehicle, INITIAL_VEHICLE } from './vehicle'
import { advancePaceAlert, INITIAL_PACE_ALERT, paceDirection } from './paceAlert'
import { defaultRunName } from './naming'
import type { Sample } from './types'

const fix = (o: Partial<Sample> = {}): Sample => ({ timestamp: 1_000_000, lat: 0.5, lon: 0.5, accuracy: 5, altitude: null, speed: null, ...o })

describe('geo', () => {
  it('haversine: one degree of latitude is about 111.2 km, zero for the same point', () => {
    expect(haversine(0.5, 0.5, 1.5, 0.5)).toBeCloseTo(111_195, -2)
    expect(haversine(0.5, 0.5, 0.5, 0.5)).toBe(0)
  })
  it('haversine matches a known city pair within 0.5% (London to Paris, about 343 km)', () => {
    const d = haversine(51.5074, -0.1278, 48.8566, 2.3522)
    expect(d / 1000).toBeGreaterThan(341)
    expect(d / 1000).toBeLessThan(346)
  })
  it('destination and bearing round trip', () => {
    const p = destination(0.5, 0.5, 90, 1000)
    expect(haversine(0.5, 0.5, p.lat, p.lon)).toBeCloseTo(1000, 1)
    expect(bearing(0.5, 0.5, p.lat, p.lon)).toBeCloseTo(90, 0)
  })
  it('pace and statistics helpers', () => {
    expect(paceSecPerKm(1000, 300_000)).toBe(300)
    expect(paceSecPerKm(0, 300_000)).toBeNull()
    expect(paceSecPerKm(1000, 0)).toBeNull()
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(2.5)
    expect(median([])).toBeNull()
    expect(mean([1, 2, 3])).toBe(2)
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2)
    expect(stdev([1])).toBeNull()
  })
})

describe('fix filter (ported from the earlier Runr app)', () => {
  const a = fix()
  const north = (m: number, o: Partial<Sample> = {}): Sample => ({ ...fix({ timestamp: 1_001_000 }), ...destination(0.5, 0.5, 0, m), ...o })
  it('accepts the first fix and a normal step', () => {
    expect(shouldAccept(null, a).accepted).toBe(true)
    expect(shouldAccept(a, north(4)).accepted).toBe(true)
  })
  it('rejects bad accuracy: over 40 m, zero, and null when accuracy is required', () => {
    expect(shouldAccept(null, fix({ accuracy: 41 }))).toEqual({ accepted: false, reason: 'low-accuracy' })
    expect(shouldAccept(null, fix({ accuracy: 0 }))).toEqual({ accepted: false, reason: 'low-accuracy' })
    expect(shouldAccept(null, fix({ accuracy: null }))).toEqual({ accepted: false, reason: 'low-accuracy' })
    expect(shouldAccept(null, fix({ accuracy: null }), { maxAccuracyM: 40, maxSpeedMps: 12, requireAccuracy: false }).accepted).toBe(true)
  })
  it('rejects a fix whose time does not advance', () => {
    expect(shouldAccept(a, fix({ timestamp: a.timestamp }))).toEqual({ accepted: false, reason: 'stale' })
    expect(shouldAccept(a, fix({ timestamp: a.timestamp - 5 }))).toEqual({ accepted: false, reason: 'stale' })
  })
  it('rejects stationary wobble as duplicate (both speeds near zero, small step, and the 3 m raw floor)', () => {
    expect(shouldAccept(fix({ speed: 0.1 }), north(1.5, { speed: 0.2 }))).toEqual({ accepted: false, reason: 'duplicate' })
    expect(shouldAccept(a, north(2.5))).toEqual({ accepted: false, reason: 'duplicate' })
  })
  it('rejects an impossible speed (over 12 m/s) but keeps a sprint', () => {
    expect(shouldAccept(a, north(40))).toEqual({ accepted: false, reason: 'impossible-speed' })
    expect(shouldAccept(a, north(9)).accepted).toBe(true)
  })
  it('adaptive minimum step: 2 m when sharp, grows with fuzz, capped at 10 m', () => {
    expect(adaptiveMinStep(5)).toBe(2)
    expect(adaptiveMinStep(0)).toBe(2)
    expect(adaptiveMinStep(14)).toBe(9)
    expect(adaptiveMinStep(30)).toBe(10)
  })
})

describe('start-up lock (3 fixes within 20 m accuracy and 15 m of each other)', () => {
  const at = (i: number, o: Partial<Sample> = {}): Sample => fix({ timestamp: 1_000_000 + i * 1000, ...o })
  it('is ready on the third stable fix, not before', () => {
    let st = INITIAL_LOCK
    const r1 = advanceLock(st, at(0))
    st = r1.state
    expect(r1.ready).toBe(false)
    const r2 = advanceLock(st, at(1, destination(0.5, 0.5, 0, 4)))
    st = r2.state
    expect(r2.ready).toBe(false)
    expect(advanceLock(st, at(2, destination(0.5, 0.5, 0, 8))).ready).toBe(true)
  })
  it('a fix worse than 20 m resets the count', () => {
    let st = advanceLock(INITIAL_LOCK, at(0)).state
    st = advanceLock(st, at(1)).state
    const r = advanceLock(st, at(2, { accuracy: 25 }))
    expect(r.ready).toBe(false)
    expect(r.state).toEqual(INITIAL_LOCK)
  })
  it('a fix more than 15 m away (and 1.5 x accuracy) restarts the count at one', () => {
    let st = advanceLock(INITIAL_LOCK, at(0)).state
    st = advanceLock(st, at(1)).state
    const r = advanceLock(st, at(2, destination(0.5, 0.5, 0, 60)))
    expect(r.ready).toBe(false)
    expect(r.state.consecutive).toBe(1)
  })
  it('accuracy widens the radius: two 18 m fixes 25 m apart still count', () => {
    let st = advanceLock(INITIAL_LOCK, at(0, { accuracy: 18 })).state
    st = advanceLock(st, at(1, { accuracy: 18, ...destination(0.5, 0.5, 0, 25) })).state
    expect(st.consecutive).toBe(2)
  })
  it('ignores a repeated timestamp', () => {
    const st = advanceLock(INITIAL_LOCK, at(0)).state
    expect(advanceLock(st, at(0)).state).toBe(st)
  })
  it('after 90 s a 35 m fix may force the lock; before that it may not', () => {
    expect(shouldForceLock(89_000, fix({ accuracy: 30 }))).toBe(false)
    expect(shouldForceLock(90_000, fix({ accuracy: 30 }))).toBe(true)
    expect(shouldForceLock(90_000, fix({ accuracy: 36 }))).toBe(false)
    expect(shouldForceLock(90_000, fix({ accuracy: null }))).toBe(false)
  })
})

describe('elevation', () => {
  it('ignores wobble under 5 m and counts a real climb and descent', () => {
    expect(summarizeElevation([100, 102, 99, 103, 101, 100])).toEqual({ gainM: 0, lossM: 0 })
    const climb = Array.from({ length: 21 }, (_, i) => 100 + i * 2.5) // 50 m up
    const down = Array.from({ length: 11 }, (_, i) => 150 - i * 2) // 20 m down
    const r = summarizeElevation([...climb, ...down])
    expect(r.gainM).toBeGreaterThanOrEqual(45)
    expect(r.gainM).toBeLessThanOrEqual(50)
    expect(r.lossM).toBeGreaterThanOrEqual(10) // the 5-sample median lags the tail of the descent by ~4 m
    expect(r.lossM).toBeLessThanOrEqual(20)
  })
  it('a single wild altitude spike does not become a climb (median of 3)', () => {
    expect(summarizeElevation([100, 100, 130, 100, 100, 100])).toEqual({ gainM: 0, lossM: 0 })
  })
  it('skips null and non-finite altitudes', () => {
    let s = INITIAL_ELEVATION
    s = stepElevation(s, null)
    s = stepElevation(s, Number.NaN)
    expect(s).toBe(INITIAL_ELEVATION)
  })
})

describe('calories (MET by speed, ported)', () => {
  it('10 km/h for an hour at 70 kg is 10.5 MET x 70 kg = 735 kcal', () => {
    expect(estimateCaloriesKcal(10_000, 3_600_000, 70)).toBe(735)
  })
  it('walking pace uses the 8.3 floor; sprint pace the 12.3 ceiling', () => {
    expect(estimateCaloriesKcal(6_000, 3_600_000, 70)).toBe(Math.round(8.3 * 70))
    expect(estimateCaloriesKcal(15_000, 3_600_000, 70)).toBe(Math.round(12.3 * 70))
  })
  it('null without distance, time or weight; default weight is flagged', () => {
    expect(estimateCaloriesKcal(0, 1000, 70)).toBeNull()
    expect(estimateCaloriesKcal(1000, 0, 70)).toBeNull()
    expect(estimateCaloriesKcal(1000, 1000, 0)).toBeNull()
    expect(resolveWeight(null)).toEqual({ weightKg: 70, usedDefault: true })
    expect(resolveWeight(82)).toEqual({ weightKg: 82, usedDefault: false })
  })
})

describe('cadence from the accelerometer', () => {
  it('counts a 170 steps/min signal over 30 s within 3%', () => {
    let st = INITIAL_CADENCE
    const stepMs = 60_000 / 170
    for (let t = 0; t < 30_000; t += 20) {
      const phase = (t % stepMs) / stepMs
      const peak = phase < 0.15 ? 4 : 0 // impact spike on top of gravity
      st = advanceCadence(st, { x: 0, y: 0, z: 9.8 + peak, timestamp: t })
    }
    const spm = cadenceSpm(st.stepCount, 30_000) as number
    expect(spm).toBeGreaterThan(165)
    expect(spm).toBeLessThan(175)
  })
  it('a debounce of 220 ms stops double counting; no steps gives null', () => {
    let st = INITIAL_CADENCE
    st = advanceCadence(st, { x: 0, y: 0, z: 9.8, timestamp: 0 })
    st = advanceCadence(st, { x: 0, y: 0, z: 14, timestamp: 100 })
    st = advanceCadence(st, { x: 0, y: 0, z: 9.8, timestamp: 150 })
    st = advanceCadence(st, { x: 0, y: 0, z: 14, timestamp: 200 })
    expect(st.stepCount).toBe(1)
    expect(cadenceSpm(0, 1000)).toBeNull()
  })
})

describe('vehicle detector', () => {
  it('prompts after 30 s at 25 km/h or more, and resets when slower', () => {
    let st = INITIAL_VEHICLE
    let r = advanceVehicle(st, 8, 0)
    st = r.state
    for (let t = 1000; t <= 29_000; t += 1000) {
      r = advanceVehicle(st, 8, t)
      st = r.state
      expect(r.prompt).toBe(false)
    }
    r = advanceVehicle(st, 8, 30_000)
    expect(r.prompt).toBe(true)
    expect(advanceVehicle(r.state, 3, 31_000).state).toEqual(INITIAL_VEHICLE)
    expect(advanceVehicle(INITIAL_VEHICLE, null, 0).prompt).toBe(false)
  })
})

describe('pace alert', () => {
  it('direction is relative to a 10% band', () => {
    expect(paceDirection(300, 300)).toBeNull()
    expect(paceDirection(260, 300)).toBe('fast')
    expect(paceDirection(340, 300)).toBe('slow')
    expect(paceDirection(null, 300)).toBeNull()
    expect(paceDirection(300, undefined)).toBeNull()
  })
  it('announces once after the deviation is sustained 15 s, and not again until it clears', () => {
    let st = INITIAL_PACE_ALERT
    const out: Array<string | null> = []
    for (let t = 0; t <= 40_000; t += 5_000) {
      const r = advancePaceAlert(st, t, 340, 300)
      st = r.state
      out.push(r.announce)
    }
    expect(out.filter(Boolean)).toEqual(['slow'])
    expect(out.indexOf('slow')).toBe(3) // t = 15 s
    expect(advancePaceAlert(st, 50_000, 300, 300).state).toEqual(INITIAL_PACE_ALERT)
  })
})

describe('naming', () => {
  it('names a run by local time of day', () => {
    expect(defaultRunName(Date.UTC(2026, 9, 18, 7, 30))).toBe('Morning run')
    expect(defaultRunName(Date.UTC(2026, 9, 18, 7, 30), 180)).toBe('Morning run') // 10:30 local
    expect(defaultRunName(Date.UTC(2026, 9, 18, 14, 0))).toBe('Afternoon run')
    expect(defaultRunName(Date.UTC(2026, 9, 18, 19, 0))).toBe('Evening run')
    expect(defaultRunName(Date.UTC(2026, 9, 18, 2, 0))).toBe('Night run')
  })
})
