// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunPlan } from '@goose/flock-events'
import type { RunLoad } from '../../engine/readiness'
import { loadGuard } from './loadGuard'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 26, 8, 0, 0) // Thu 26 Nov 2026
const km = (v: number): number => v * 1000
const run = (daysBack: number, distanceKm: number): RunLoad => ({ startedAt: NOW - daysBack * DAY, distanceM: km(distanceKm), movingMs: distanceKm * 400_000 })

/** Four baseline weeks of 30, 29, 31, 32 km (oldest first, one run each) and the given runs this week. */
const history = (...thisWeek: RunLoad[]): RunLoad[] => [run(31, 30), run(24, 29), run(17, 31), run(10, 32), ...thisWeek]

const BANNED = /injur|risk|overtrain|medical|doctor|diagnos|danger/i

describe('loadGuard: the history gate', () => {
  it('is silent for a new user: run 2 is never a spike', () => {
    expect(loadGuard([run(2, 5), run(0.1, 6)], NOW, 0, null)).toBeNull()
    expect(loadGuard([], NOW, 0, null)).toBeNull()
  })
  it('is silent with two weeks of history, however big the week', () => {
    expect(loadGuard([run(13, 10), run(9, 10), run(5, 30), run(1, 30)], NOW, 0, null)).toBeNull()
  })
  it('is silent when the oldest run is under 21 days old', () => {
    expect(loadGuard([run(20, 30), run(14, 30), run(9, 30), run(1, 60)], NOW, 0, null)).toBeNull()
  })
  it('is silent when runs fall in only two of the four baseline weeks', () => {
    expect(loadGuard([run(40, 30), run(31, 30), run(24, 30), run(1, 60)], NOW, 0, null)).toBeNull()
  })
  it('passes with three of four baseline weeks', () => {
    expect(loadGuard([run(40, 30), run(31, 30), run(24, 30), run(17, 30), run(3, 20)], NOW, 0, null)).not.toBeNull()
  })
})

describe('loadGuard: the guard', () => {
  const plan: RunPlan = { kind: 'easy', distanceM: km(4), ref: 'coach:2026-11-26' }
  it('+33 % is "up", with the easy sentence and the alternative', () => {
    const g = loadGuard(history(run(2, 41.2 - 0), run(0.5, 0)), NOW, 0, plan)
    // baseline 30.5, week 41.2 -> +35 %
    expect(g?.kind).toBe('guard')
    if (g?.kind !== 'guard') return
    expect(g.level).toBe('up')
    expect(g.pct).toBe(35)
    expect(g.weekM).toBe(km(41.2))
    expect(g.usualM).toBe(km(30.5))
    expect(g.sentence).toBe("Today's easy 4 km fits. If your legs feel heavy, run less or rest.")
    expect(g.alternative?.label).toBe('Run 3 km instead')
    // the alternative keeps Repr's ref and is the shorter plan
    expect(g.alternative?.plan).toEqual({ kind: 'easy', distanceM: km(3), ref: 'coach:2026-11-26' })
  })
  it('+60 % is "high" whatever today is', () => {
    const g = loadGuard(history(run(2, 49)), NOW, 0, { kind: 'tempo', durationSec: 1500 })
    expect(g).toMatchObject({ kind: 'guard', level: 'high', pct: 61 })
    if (g?.kind === 'guard') expect(g.sentence).toBe('This week is 61 % above your usual. Keep today easy.')
  })
  it('the thresholds: just under 1.3 is no guard, 1.3 and over is "up", 1.5 and over is "high"', () => {
    const base = [run(31, 20), run(24, 20), run(17, 20), run(10, 20)] // baseline 20 km
    expect(loadGuard([...base, run(2, 25.9)], NOW, 0, null)?.kind).not.toBe('guard') // 1.295
    expect(loadGuard([...base, run(2, 26.2)], NOW, 0, null)).toMatchObject({ level: 'up' }) // 1.31
    expect(loadGuard([...base, run(2, 29.8)], NOW, 0, null)).toMatchObject({ level: 'up' }) // 1.49
    expect(loadGuard([...base, run(2, 30.2)], NOW, 0, null)).toMatchObject({ level: 'high' }) // 1.51
  })
  it('up with a hard day says easy is fine too', () => {
    for (const [plan, word] of [
      [{ kind: 'tempo', durationSec: 1500 }, 'tempo'],
      [{ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }, 'intervals'],
      [{ kind: 'long', distanceM: km(16) }, 'long run'],
    ] as [RunPlan, string][]) {
      const g = loadGuard(history(run(2, 41)), NOW, 0, plan)
      expect(g).toMatchObject({ kind: 'guard', level: 'up', sentence: `Today's ${word} comes on top of a big week. Easy is fine too.` })
    }
  })
  it('up or high with no plan, or an own target: the plain sentence and no alternative', () => {
    for (const p of [null, { distanceM: km(8) } as RunPlan]) {
      const g = loadGuard(history(run(2, 41)), NOW, 0, p)
      expect(g).toMatchObject({ kind: 'guard', sentence: 'A bigger week than usual. Keep today easy.' })
      if (p === null) expect(g && 'alternative' in g).toBe(false)
    }
  })
  it('no sentence uses a medical word', () => {
    const sentences: string[] = []
    for (const week of [41, 49, 60]) {
      for (const p of [null, { kind: 'easy', distanceM: km(4) }, { kind: 'recovery', durationSec: 1200 }, { kind: 'tempo', durationSec: 1500 }, { kind: 'long', distanceM: km(16) }, { kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }] as (RunPlan | null)[]) {
        const g = loadGuard(history(run(2, week)), NOW, 0, p)
        if (g) sentences.push(g.sentence, g.kind === 'guard' ? (g.alternative?.label ?? '') : '')
      }
    }
    for (const plan of [{ distanceM: km(10) }, null]) {
      for (const week of [15, 30]) {
        const g = loadGuard(history(run(2, week)), NOW, 0, null, { plannedTotalM: plan?.distanceM ?? null })
        if (g) sentences.push(g.sentence)
      }
    }
    expect(sentences.length).toBeGreaterThan(10)
    for (const s of sentences) expect(s).not.toMatch(BANNED)
  })
})

describe('loadGuard: the alternative and its minimums', () => {
  const alt = (plan: RunPlan) => {
    const g = loadGuard(history(run(2, 45)), NOW, 0, plan)
    return g?.kind === 'guard' ? g.alternative : undefined
  }
  it('distance: 75 % rounded down, at least 2 km', () => {
    expect(alt({ kind: 'easy', distanceM: km(5) })?.label).toBe('Run 3 km instead')
    expect(alt({ kind: 'easy', distanceM: km(10) })?.label).toBe('Run 7 km instead')
    expect(alt({ kind: 'easy', distanceM: km(3) })?.label).toBe('Run 2 km instead')
    expect(alt({ kind: 'easy', distanceM: km(2) })).toBeUndefined() // nothing shorter than the floor
  })
  it('duration: 75 % rounded down to 5 min, at least 10 min', () => {
    expect(alt({ kind: 'easy', durationSec: 1800 })?.label).toBe('Run 20 min instead')
    expect(alt({ kind: 'easy', durationSec: 2400 })?.label).toBe('Run 30 min instead')
    expect(alt({ kind: 'easy', durationSec: 900 })?.label).toBe('Run 10 min instead')
    expect(alt({ kind: 'easy', durationSec: 600 })).toBeUndefined()
    expect(alt({ kind: 'easy', durationSec: 1800 })?.plan.durationSec).toBe(1200)
  })
  it('intervals: two reps fewer, at least 2', () => {
    expect(alt({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } })?.label).toBe('Run 3 reps instead')
    expect(alt({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } })?.plan.intervals?.reps).toBe(3)
    expect(alt({ kind: 'intervals', intervals: { reps: 3, workSec: 240, restSec: 120 } })?.label).toBe('Run 2 reps instead')
    expect(alt({ kind: 'intervals', intervals: { reps: 2, workSec: 240, restSec: 120 } })).toBeUndefined()
  })
  it('keeps ref and programDayId-bearing fields, and a distance plan loses its duration', () => {
    const a = alt({ kind: 'easy', distanceM: km(5), durationSec: 1800, ref: 'coach:x', paceRangeSecPerKm: [390, 420] })
    expect(a?.plan).toEqual({ kind: 'easy', distanceM: km(3), ref: 'coach:x', paceRangeSecPerKm: [390, 420] })
  })
  it('in miles', () => {
    const g = loadGuard(history(run(2, 45)), NOW, 0, { kind: 'easy', distanceM: 8046.72 }, { units: 'mi' }) // 5 mi
    expect(g?.kind === 'guard' && g.alternative?.label).toBe('Run 3 mi instead')
    expect(g?.kind === 'guard' && g.alternative?.plan.distanceM).toBeCloseTo(3 * 1609.344, 3)
  })
})

describe('loadGuard: track, bigger, usual', () => {
  const quiet = history(run(2, 20)) // 20 km this week: no guard
  it('YOUR USUAL with no Repr week', () => {
    const g = loadGuard(quiet, NOW, 0, null)
    expect(g).toEqual({ kind: 'usual', weeksM: [km(29), km(31), km(32)], sentence: 'About 31 km a week over the last three weeks.' })
  })
  it('ON TRACK when the planned week is at most 1.3 x your usual', () => {
    const g = loadGuard(quiet, NOW, 0, null, { plannedTotalM: km(34.6) })
    expect(g).toMatchObject({ kind: 'track', sentence: 'Your last three weeks: 29, 31, 32 km.' })
  })
  it('A BIGGER WEEK when it is more', () => {
    const g = loadGuard(quiet, NOW, 0, null, { plannedTotalM: km(45) })
    expect(g).toMatchObject({ kind: 'bigger', sentence: '45 km planned. Your usual is about 31 km.' })
  })
  it('weeks are Monday weeks in the device zone', () => {
    // a run on Sunday 22 Nov 23:30 UTC is Monday 23 Nov in UTC+2: it belongs to the current week, not the last full one
    const sunLate: RunLoad = { startedAt: Date.UTC(2026, 10, 22, 23, 30), distanceM: km(10), movingMs: 3_600_000 }
    const base = history()
    const utc = loadGuard([...base, sunLate], NOW, 0, null)
    const east = loadGuard([...base, sunLate], NOW, 120, null)
    expect(utc && 'weeksM' in utc && utc.weeksM[2]).toBe(km(42))
    expect(east && 'weeksM' in east && east.weeksM[2]).toBe(km(32))
  })
  it('miles', () => {
    expect(loadGuard(quiet, NOW, 0, null, { units: 'mi' })).toMatchObject({ sentence: 'About 19 mi a week over the last three weeks.' })
  })
})
