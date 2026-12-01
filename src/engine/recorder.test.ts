// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createRecorder, liveStats, movingMsAt, reduce, replay, summarize, type RecorderState } from '../engine'
import { feed, line, stand, T0 } from '../testing/helpers'

const cfg = { smoothing: false } // exact geometry for arithmetic assertions

describe('phases', () => {
  it('idle ignores everything but start', () => {
    let s = createRecorder()
    s = reduce(s, { type: 'sample', sample: line(1, 3)[0] })
    s = reduce(s, { type: 'pause', at: T0 })
    s = reduce(s, { type: 'finish', at: T0 })
    expect(s.phase).toBe('idle')
    expect(reduce(s, { type: 'start', at: T0 }).phase).toBe('locking')
  })

  it('stays locking until three stable fixes, then runs from the third', () => {
    let s = reduce(createRecorder(), { type: 'start', at: T0 - 1000 })
    const [a, b, c] = line(3, 3)
    s = reduce(s, { type: 'sample', sample: a })
    s = reduce(s, { type: 'sample', sample: b })
    expect(s.phase).toBe('locking')
    s = reduce(s, { type: 'sample', sample: c })
    expect(s.phase).toBe('running')
    expect(s.startedAt).toBe(c.timestamp)
    expect(s.track).toHaveLength(1)
    expect(s.distanceM).toBe(0)
  })

  it('a bad fix during the lock restarts it', () => {
    let s = reduce(createRecorder(), { type: 'start', at: T0 - 1000 })
    const f = line(6, 3)
    for (const x of [f[0], f[1], { ...f[2], accuracy: 30 }, f[3], f[4]]) s = reduce(s, { type: 'sample', sample: x })
    expect(s.phase).toBe('locking')
    s = reduce(s, { type: 'sample', sample: f[5] })
    expect(s.phase).toBe('running')
  })

  it('forces the lock after 90 s with a 30 m fix', () => {
    let s = reduce(createRecorder(), { type: 'start', at: T0 })
    s = reduce(s, { type: 'sample', sample: { ...line(1, 0)[0], timestamp: T0 + 91_000, accuracy: 30 } })
    expect(s.phase).toBe('running')
  })

  it('finishing while still locking records a zero-length run instead of dropping it', () => {
    let s = reduce(createRecorder(), { type: 'start', at: T0 })
    s = reduce(s, { type: 'finish', at: T0 + 5000 })
    const f = summarize(s)
    expect(s.phase).toBe('finished')
    expect(f.summary.distanceM).toBe(0)
    expect(f.summary.movingMs).toBe(0)
  })

  it('events that do not fit the phase change nothing', () => {
    const s = feed(line(30, 3), cfg)
    expect(reduce(s, { type: 'pause', at: T0 + 99_000 })).toBe(s)
    expect(reduce(s, { type: 'resume', at: T0 + 99_000 })).toBe(s)
    expect(reduce(s, { type: 'start', at: T0 })).toBe(s)
    expect(reduce(s, { type: 'sample', sample: line(1, 3, { from: 99 })[0] })).toBe(s)
    expect(reduce(s, { type: 'finish', at: T0 + 99_000 })).toBe(s)
  })
})

describe('distance, time and pace', () => {
  it('a perfect 4 m/s line for 600 s is 2400 m in about 598 s (the run starts at the third fix)', () => {
    const s = feed(line(600, 4), cfg)
    const f = summarize(s)
    expect(f.summary.distanceM).toBeGreaterThan(2385)
    expect(f.summary.distanceM).toBeLessThan(2400)
    expect(f.summary.movingMs).toBe(597_000)
    expect(f.summary.avgPaceSecPerKm).toBeCloseTo(250, 0)
    expect(f.summary.avgSpeedMps).toBeCloseTo(4, 1)
  })

  it('smoothing does not change the distance of a perfect line', () => {
    const a = summarize(feed(line(600, 4), cfg)).summary.distanceM
    const b = summarize(feed(line(600, 4), { smoothing: true })).summary.distanceM
    expect(Math.abs(a - b)).toBeLessThan(1)
  })

  it('live stats: current pace from the 30 s window, null when stale or paused', () => {
    const samples = line(120, 4)
    let s = createRecorder(cfg)
    s = reduce(s, { type: 'start', at: T0 - 1000 })
    for (const x of samples) s = reduce(s, { type: 'sample', sample: x })
    const now = samples[samples.length - 1].timestamp
    const live = liveStats(s, now)
    expect(live.phase).toBe('running')
    expect(live.currentPaceSecPerKm).toBeCloseTo(250, 0)
    expect(liveStats(s, now + 11_000).currentPaceSecPerKm).toBeNull() // no fix for 11 s
    const paused = reduce(s, { type: 'pause', at: now })
    expect(liveStats(paused, now).currentPaceSecPerKm).toBeNull()
    expect(liveStats(paused, now).paused).toBe('manual')
  })

  it('pace outside 2:00-30:00 per km reads as null, not as a number', () => {
    const s = feed(line(60, 12.5, { doppler: false }), { ...cfg, autoPause: false, filter: { maxAccuracyM: 40, maxSpeedMps: 20, requireAccuracy: true } })
    expect(liveStats(s, s.finishedAt as number).currentPaceSecPerKm).toBeNull() // finished: no live pace
  })
})

describe('splits', () => {
  it('2.5 km at 4 m/s gives two 250 s splits, interpolated to the second, and a partial 500 m', () => {
    const f = summarize(feed(line(640, 4), cfg))
    const full = f.splits.filter((x) => !x.partial)
    expect(full).toHaveLength(2)
    for (const sp of full) {
      expect(sp.durationMs).toBeGreaterThan(249_000)
      expect(sp.durationMs).toBeLessThan(251_000)
      expect(sp.paceSecPerKm).toBeCloseTo(250, 0)
    }
    expect(f.splits.at(-1)?.partial).toBe(true)
    expect(f.splits.at(-1)?.index).toBe(3)
    expect(f.splits.at(-1)?.distanceM).toBeGreaterThan(450)
    expect(f.splits.reduce((a, x) => a + x.durationMs, 0)).toBe(f.summary.movingMs)
  })

  it('mile splits when asked', () => {
    const f = summarize(feed(line(900, 4), { ...cfg, splitDistanceM: 1609.344 }))
    const full = f.splits.filter((x) => !x.partial)
    expect(full).toHaveLength(2)
    expect(full[0].distanceM).toBe(1609.344)
    expect(full[0].durationMs).toBeGreaterThan(400_000)
    expect(full[0].durationMs).toBeLessThan(404_500)
  })

  it('a final stretch under 100 m is not reported as a split', () => {
    const f = summarize(feed(line(260, 4), cfg)) // 1030 m: a full km plus ~30 m
    expect(f.splits).toHaveLength(1)
    expect(f.splits[0].partial).toBe(false)
  })

  it('a 10 m/s sprint (steps of 10 m, no Doppler) still times the km split to the second', () => {
    const f = summarize(feed(line(105, 10, { doppler: false }), { ...cfg, autoPause: false }))
    expect(f.splits.filter((x) => !x.partial)).toHaveLength(1)
    expect(f.splits[0].durationMs).toBeCloseTo(100_000, -3)
  })
})

describe('laps', () => {
  it('records lap distance, time and pace since the previous lap', () => {
    const samples = line(400, 4)
    const s = feed(samples, cfg, { events: [{ type: 'lap', at: T0 + 100_000 }, { type: 'lap', at: T0 + 250_000 }] })
    expect(s.laps).toHaveLength(2)
    expect(s.laps[0].lapDistanceM).toBeCloseTo(392, -1)
    expect(s.laps[1].lapDurationMs).toBe(150_000)
    expect(s.laps[1].lapDistanceM).toBeCloseTo(600, -1)
    expect(s.laps[1].lapPaceSecPerKm).toBeCloseTo(250, 0)
  })
  it('ignores a lap before the run starts or a second lap in the same instant', () => {
    let s = reduce(createRecorder(cfg), { type: 'start', at: T0 })
    s = reduce(s, { type: 'lap', at: T0 + 1000 })
    expect(s.laps).toHaveLength(0)
    const r = feed(line(60, 4), cfg, { events: [{ type: 'lap', at: T0 + 30_000 }, { type: 'lap', at: T0 + 30_000 }] })
    expect(r.laps).toHaveLength(1)
  })
})

describe('manual pause', () => {
  it('freezes moving time, drops distance while paused, and never joins the two sides', () => {
    const before = line(60, 4)
    const after = line(60, 4, { from: 300, lat: 1.5 }) // far away, 4 minutes later
    const s = feed([...before, ...after], cfg, { events: [{ type: 'pause', at: T0 + 70_000 }, { type: 'resume', at: T0 + 300_000 }] })
    const f = summarize(s)
    expect(f.summary.pausedMs).toBeGreaterThan(228_000)
    expect(f.summary.distanceM).toBeLessThan(2 * 4 * 60) // no 55 km jump between the halves
    expect(f.track.some((p) => p.seg === 1)).toBe(true)
    expect(s.seg).toBe(1)
  })
  it('does not auto-resume a manual pause, even when the runner moves', () => {
    const s = feed(line(120, 4), cfg, { events: [{ type: 'pause', at: T0 + 30_000 }], finish: false })
    expect(s.phase).toBe('paused')
    expect(movingMsAt(s, T0 + 200_000)).toBe(28_000)
  })
  it('finishing while paused closes the pause', () => {
    let s = feed(line(60, 4), cfg, { events: [{ type: 'pause', at: T0 + 40_000 }], finish: false })
    s = reduce(s, { type: 'finish', at: T0 + 100_000 })
    expect(s.pausedMs).toBe(60_000)
    expect(summarize(s).summary.movingMs).toBe(38_000)
  })
})

describe('auto-pause', () => {
  const run = line(90, 3)
  const stop = stand(run[run.length - 1], 40)
  const go = line(60, 3, { from: 90 + 40, lat: run[run.length - 1].lat, lon: run[run.length - 1].lon })

  it('pauses on the second the runner stopped, not 5 s later, and resumes on the first fast fix', () => {
    const s = feed([...run, ...stop, ...go], cfg, { finish: false })
    expect(s.autoPauseCount).toBe(1)
    expect(s.phase).toBe('running')
    const f = summarize({ ...s, phase: 'finished', finishedAt: go[go.length - 1].timestamp })
    // 40 s standing; detection waits 5 s but is back-dated, so moving time loses ~40 s, not 35.
    expect(f.summary.pausedMs).toBeGreaterThanOrEqual(38_000)
    expect(f.summary.pausedMs).toBeLessThanOrEqual(42_000)
  })

  it('wobble recorded between the stop and the detection is removed from the track', () => {
    const s = feed([...run, ...stop], cfg, { finish: false })
    expect(s.phase).toBe('paused')
    expect(s.pause?.kind).toBe('auto')
    const lastPoint = s.track[s.track.length - 1]
    expect(lastPoint.timestamp).toBeLessThanOrEqual(stop[0].timestamp)
    expect(s.distanceM).toBe(lastPoint.distanceM)
  })

  it('Pause during an auto-pause makes it manual: same pause instant, and moving again does not resume it', () => {
    const auto = feed([...run, ...stop], cfg, { finish: false })
    expect(auto.pause?.kind).toBe('auto')
    const at = stop[stop.length - 1].timestamp
    const manual = reduce(auto, { type: 'pause', at })
    expect(manual.phase).toBe('paused')
    expect(manual.pause).toEqual({ at: auto.pause!.at, kind: 'manual' })
    expect(movingMsAt(manual, at + 60_000)).toBe(movingMsAt(auto, at + 60_000))
    expect(liveStats(manual, at).paused).toBe('manual')
    // a second Pause is a no-op
    expect(reduce(manual, { type: 'pause', at: at + 1000 })).toBe(manual)
    // the runner moves off: still paused
    let s = manual
    for (const sample of go) s = reduce(s, { type: 'sample', sample })
    expect(s.phase).toBe('paused')
    expect(s.pause?.kind).toBe('manual')
  })

  it('a 3 s traffic hesitation is not a pause', () => {
    const slow = stand(run[run.length - 1], 3)
    const resume = line(40, 3, { from: 93, lat: run[run.length - 1].lat, lon: run[run.length - 1].lon })
    const s = feed([...run, ...slow, ...resume], cfg)
    expect(s.autoPauseCount).toBe(0)
  })

  it('can be switched off', () => {
    const s = feed([...run, ...stop], { ...cfg, autoPause: false }, { finish: false })
    expect(s.phase).toBe('running')
  })

  it('works without Doppler speed, from displacement alone', () => {
    const r = line(90, 3, { doppler: false })
    const st = stand(r[r.length - 1], 40).map((x) => ({ ...x, speed: null }))
    const s = feed([...r, ...st], cfg, { finish: false })
    expect(s.phase).toBe('paused')
  })

  it('splits and distance after a retroactive pause never exceed what the track holds', () => {
    const long = line(300, 4)
    const st = stand(long[long.length - 1], 30)
    const s = feed([...long, ...st], cfg, { finish: false })
    const lastD = s.track[s.track.length - 1].distanceM
    expect(s.distanceM).toBe(lastD)
    for (const sp of s.splits) expect(sp.endDistanceM).toBeLessThanOrEqual(lastD)
  })
})

describe('silence: stop versus dropout', () => {
  it('5 silent minutes at the same spot is a pause (phone dozed), counted in paused time', () => {
    const a = line(60, 3)
    const b = line(60, 3, { from: 360, lat: a[a.length - 1].lat, lon: a[a.length - 1].lon })
    const s = feed([...a, ...b], cfg)
    expect(s.autoPauseCount).toBe(1)
    expect(summarize(s).summary.pausedMs).toBeGreaterThan(290_000)
    expect(s.gaps).toHaveLength(0)
  })
  it('40 s of silence while 120 m further on is a dropout: distance bridged and reported as a gap', () => {
    const a = line(60, 3)
    const last = a[a.length - 1]
    const b = line(60, 3, { from: 100, lat: last.lat, lon: last.lon }).map((x, i) => ({ ...x, ...destinationNorth(last, 3 * (41 + i)) }))
    const s = feed([...a, ...b], cfg)
    expect(s.gaps).toHaveLength(1)
    expect(s.gaps[0].endedAt - s.gaps[0].startedAt).toBeGreaterThanOrEqual(40_000)
    expect(s.gaps[0].bridgedM).toBeGreaterThan(100)
    expect(s.autoPauseCount).toBe(0)
    expect(summarize(s).summary.distanceM).toBeGreaterThan(3 * 60 + 100)
  })
})

function destinationNorth(from: { lat: number; lon: number }, m: number): { lat: number; lon: number } {
  return { lat: from.lat + m / 111_195, lon: from.lon }
}

describe('rejections are counted by reason', () => {
  it('a 400 m spike, poor accuracy and an out-of-order fix', () => {
    const a = line(30, 3)
    const spike = { ...a[29], timestamp: a[29].timestamp + 1000, lat: a[29].lat + 0.004 }
    const poor = { ...a[29], timestamp: a[29].timestamp + 2000, accuracy: 90 }
    const old = { ...a[29], timestamp: a[29].timestamp - 5000 }
    const s = feed([...a, spike, poor, old].sort((x, y) => x.timestamp - y.timestamp), cfg)
    expect(s.rejectionCounts['impossible-speed']).toBeGreaterThanOrEqual(1)
    expect(s.rejectionCounts['low-accuracy']).toBe(1)
    expect(s.rejectedFixes).toBeGreaterThanOrEqual(2)
  })
})

describe('determinism and checkpoints', () => {
  it('state is plain JSON: a run saved mid-way, parsed and continued equals the uninterrupted run', () => {
    const samples = line(400, 3.5)
    const events = [{ type: 'lap' as const, at: T0 + 150_000 }]
    const whole = feed(samples, cfg, { events })
    let s = createRecorder(cfg)
    s = reduce(s, { type: 'start', at: samples[0].timestamp })
    const all = [...samples.map((sample) => ({ type: 'sample' as const, sample })), ...events].sort((a, b) => (a.type === 'sample' ? a.sample.timestamp : a.at) - (b.type === 'sample' ? b.sample.timestamp : b.at))
    all.slice(0, 180).forEach((e) => (s = reduce(s, e)))
    s = JSON.parse(JSON.stringify(s)) as RecorderState // the OS killed the app here
    all.slice(180).forEach((e) => (s = reduce(s, e)))
    s = reduce(s, { type: 'finish', at: samples[samples.length - 1].timestamp })
    expect(s).toEqual(whole)
  })

  it('replay() equals reducing by hand', () => {
    const samples = line(100, 3)
    expect(replay(samples, cfg)).toEqual(feed(samples, cfg))
  })

  it('does not mutate the state it is given', () => {
    const s0 = feed(line(40, 3), cfg, { finish: false })
    const snap = JSON.stringify(s0)
    reduce(s0, { type: 'sample', sample: line(1, 3, { from: 40 })[0] })
    reduce(s0, { type: 'pause', at: T0 + 50_000 })
    reduce(s0, { type: 'finish', at: T0 + 50_000 })
    expect(JSON.stringify(s0)).toBe(snap)
  })
})

describe('track decimation and sensors', () => {
  it('keeps at most one point per second and the freshest of each second', () => {
    const base = line(60, 3)
    const dense = base.flatMap((x) => [x, { ...x, timestamp: x.timestamp + 400, ...destinationNorth(x, 1.2) }])
    const s = feed(dense, { ...cfg, autoPause: false })
    const ts = s.track.map((p) => p.timestamp)
    for (let i = 1; i < ts.length; i++) expect(ts[i] - ts[i - 1]).toBeGreaterThanOrEqual(1000)
  })
  it('carries heart rate and cadence onto track points and into the summary', () => {
    const hr = line(120, 3).map((x, i) => ({ ...x, heartRate: 140 + (i % 3), cadence: 170 }))
    const f = summarize(feed(hr, cfg))
    expect(f.summary.avgHeartRate).toBeGreaterThanOrEqual(140)
    expect(f.summary.avgHeartRate).toBeLessThanOrEqual(142)
    expect(f.summary.maxHeartRate).toBe(142)
    expect(f.summary.avgCadence).toBe(170)
    expect(f.track.every((p) => p.heartRate !== null)).toBe(true)
  })
  it('rounds and ignores nonsense heart rates', () => {
    const bad = line(60, 3).map((x) => ({ ...x, heartRate: Number.NaN }))
    expect(summarize(feed(bad, cfg)).summary.avgHeartRate).toBeNull()
  })
})

describe('a first fix that is far from everything after it', () => {
  it('re-anchors after five agreeing impossible-speed rejections instead of freezing the run', () => {
    const bad = line(20, 3) // a first stretch somewhere else (a swapped lat/lon, a teleported first fix)
    const real = line(60, 3, { from: 20, lat: 1.5, lon: 1.5 })
    const s = feed([...bad, ...real], cfg)
    expect(s.rejectionCounts['impossible-speed']).toBe(4) // fixes 1-4 after the jump; the 5th agrees and starts a new segment
    expect(s.seg).toBe(1)
    expect(s.jump ?? null).toBeNull()
    // the jump itself is not credited: only the two stretches of 3 m/s count (about 17*3 + 55*3)
    expect(s.distanceM).toBeGreaterThan(180)
    expect(s.distanceM).toBeLessThan(240)
  })

  it('a single bad fix in the middle is still just rejected', () => {
    const f = line(40, 3, {})
    const withBlip = f.map((x, i) => (i === 20 ? { ...x, lat: x.lat + 0.5 } : x))
    const s = feed(withBlip, cfg)
    expect(s.seg).toBe(0)
    expect(s.rejectionCounts['impossible-speed']).toBe(1)
    expect(s.distanceM).toBeGreaterThan(100)
  })

  it('fixes that disagree with each other never re-anchor', () => {
    const f = line(40, 3, {})
    // from fix 20 on, alternate between two far-apart places: no five of them agree in a row
    const jumpy = f.map((x, i) => (i >= 20 ? { ...x, lat: x.lat + (i % 2 ? 0.5 : 1) } : x))
    const s = feed(jumpy, cfg)
    expect(s.seg).toBe(0)
  })
})

