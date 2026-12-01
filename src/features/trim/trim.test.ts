// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { finishedFixture, fixture, setup } from '../../data/__tests__/helpers'
import { runTrace } from '../../testing/helpers'
import type { TrackPoint } from '../../engine/types'
import { stepEnd, TRIM_WINDOW_MS, trimFinished, trimRange } from './trim'
import { trimRun } from './trimRun'

const within = (a: number, b: number, pct: number) => Math.abs(a - b) <= (Math.abs(b) * pct) / 100

/** A two-hour track at 3 m/s, one point every 10 s. */
function longTrack(): TrackPoint[] {
  return Array.from({ length: 721 }, (_, i) => ({
    timestamp: 1_700_000_000_000 + i * 10_000,
    lat: 0.5 + i * 0.00027,
    lon: 0.5,
    accuracy: 5,
    altitude: null,
    distanceM: i * 30,
    movingMs: i * 10_000,
    seg: 0,
    heartRate: null,
    cadence: null,
  }))
}

describe('trimFinished', () => {
  it('trimming at the last point gives the untrimmed distance within 1 %', () => {
    for (const name of ['steady-5k', 'stop-and-go-city', 'intervals']) {
      const finished = finishedFixture(name)
      const last = finished.track[finished.track.length - 1]
      const t = trimFinished(finished.track, last.timestamp)
      expect(within(t.summary.distanceM, finished.summary.distanceM, 1), name).toBe(true)
      expect(within(t.summary.movingMs, finished.summary.movingMs, 3), name).toBe(true)
    }
  })

  it('trimming earlier gives less distance and an earlier end', () => {
    const finished = finishedFixture('steady-5k')
    const last = finished.track[finished.track.length - 1]
    const t = trimFinished(finished.track, last.timestamp - 120_000)
    expect(t.summary.distanceM).toBeLessThan(finished.summary.distanceM - 200)
    expect(t.summary.endedAt).toBe(last.timestamp - 120_000)
    expect(t.track[t.track.length - 1].timestamp).toBeLessThanOrEqual(last.timestamp - 120_000)
  })

  it('respects the splits length of the runner\'s units', () => {
    const finished = finishedFixture('steady-5k')
    const last = finished.track[finished.track.length - 1]
    const mi = trimFinished(finished.track, last.timestamp, { splitDistanceM: 1609.344 })
    expect(mi.summary.splitDistanceM).toBe(1609.344)
  })

  it('refuses an end with nothing left', () => {
    const finished = finishedFixture('steady-5k')
    expect(() => trimFinished(finished.track, finished.track[0].timestamp - 1)).toThrow()
  })
})

describe('trim bounds', () => {
  const t = longTrack()

  it('the last 30 minutes only, and never before half the run', () => {
    const r = trimRange(t)!
    expect(r.max).toBe(720)
    expect(t[r.max].timestamp - t[r.min].timestamp).toBeLessThanOrEqual(TRIM_WINDOW_MS)
    expect(t[r.min].movingMs).toBeGreaterThanOrEqual(t[r.max].movingMs / 2)
    expect(t[r.min].timestamp).toBeGreaterThanOrEqual(t[r.max].timestamp - TRIM_WINDOW_MS)
  })

  it('a 40 minute run cannot go back further than half of it', () => {
    const short = t.slice(0, 241) // 40 min
    const r = trimRange(short)!
    expect(short[r.min].movingMs).toBeGreaterThanOrEqual(short[r.max].movingMs / 2)
    expect(short[r.max].timestamp - short[r.min].timestamp).toBeLessThanOrEqual(20 * 60_000 + 10_000)
  })

  it('a track too short to trim has no range', () => {
    expect(trimRange(t.slice(0, 2))).toBeNull()
  })

  it('-1 min and +1 min step the end by a minute over the points and stop at the bounds', () => {
    const r = trimRange(t)!
    let i = r.max
    i = stepEnd(t, i, -1)
    expect(t[r.max].timestamp - t[i].timestamp).toBe(60_000)
    i = stepEnd(t, i, 1)
    expect(i).toBe(r.max)
    expect(stepEnd(t, r.max, 1)).toBe(r.max)
    let j = r.max
    for (let n = 0; n < 100; n++) j = stepEnd(t, j, -1)
    expect(j).toBe(r.min)
  })
})

describe('trimRun (what the slab does)', () => {
  it('writes the trimmed run with replaceFinished and keeps name, feel, shoe, notes and report state', async () => {
    const { repos } = await setup()
    const trace = fixture('steady-5k')
    const { finished } = runTrace(trace)
    const shoe = await repos.shoes.save({ name: 'Nimbus 26' })
    const { run } = await repos.runs.create({ finished, name: 'Evening run', feel: 'right', notes: 'stopped late', shoeId: shoe.id, reportState: 'pending' })
    const track = await repos.runs.track(run.id)
    const last = track[track.length - 1]
    const out = await trimRun(repos, run.id, last.timestamp - 90_000)
    const after = (await repos.runs.get(run.id))!
    expect(after.distanceM).toBe(out.summary.distanceM)
    expect(after.distanceM).toBeLessThan(run.distanceM)
    expect(after.name).toBe('Evening run')
    expect(after.feel).toBe('right')
    expect(after.notes).toBe('stopped late')
    expect(after.shoeId).toBe(shoe.id)
    expect(after.reportState).toBe('pending')
    expect((await repos.runs.track(run.id)).length).toBe(out.track.length)
  })
})
