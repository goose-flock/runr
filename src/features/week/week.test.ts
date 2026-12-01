// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunPlannedEvent } from '@goose/flock-events'
import type { PendingPlan } from '../../flock/inbox'
import type { RunLoad } from '../../engine/readiness'
import { eggFigure, eggHeight, localDate, weekModel } from './model'

const TZ = 120 // UTC+2
const at = (y: number, m: number, d: number, h = 8, min = 0) => Date.UTC(y, m - 1, d, h, min) - TZ * 60_000
const NOW = at(2026, 11, 21, 8, 12) // Saturday 21 Nov

const run = (d: number, km: number): RunLoad => ({ startedAt: at(2026, 11, d, 7, 30), distanceM: km * 1000, movingMs: km * 400_000 })
const LOADS = [run(17, 6.02), run(19, 7.61)]

function plan(week: RunPlannedEvent['week'], date = '2026-11-21', distanceM: number | undefined = 5000): PendingPlan {
  return {
    receivedAt: NOW,
    event: {
      v: 1,
      type: 'repr.run.planned',
      id: 'repr:run-plan:coach:2026-11-21',
      source: 'repr',
      issuedAt: NOW,
      ref: 'coach:2026-11-21',
      date,
      title: 'Easy run',
      plan: { kind: 'easy', ...(distanceM !== undefined ? { distanceM } : { durationSec: 1800 }) },
      ...(week ? { week } : {}),
    },
  }
}

const DESIGN_WEEK = [
  { date: '2026-11-17', kind: 'easy' as const, distanceM: 6000 },
  { date: '2026-11-19', kind: 'intervals' as const, distanceM: 7500 },
  { date: '2026-11-21', kind: 'easy' as const, distanceM: 5000 },
  { date: '2026-11-22', kind: 'long' as const, distanceM: 16000 },
]

describe('weekModel', () => {
  it('starts on Monday in the device zone', () => {
    const m = weekModel([], null, NOW, TZ, 'km')
    expect(m.weekStart).toBe(at(2026, 11, 16, 0, 0))
    expect(m.days.map((d) => d.label).join('')).toBe('MTWTFSS')
    expect(m.days.filter((d) => d.today)).toHaveLength(1)
    expect(m.days[5].today).toBe(true)
  })

  it('a run just after midnight local belongs to its local day, not the UTC one', () => {
    const early = { startedAt: at(2026, 11, 22, 0, 30), distanceM: 5000, movingMs: 1 }
    const m = weekModel([early], null, at(2026, 11, 22, 9, 0), TZ, 'km')
    expect(m.days[6].state).toBe('done')
    expect(m.days[5].state).toBe('rest')
  })

  it('done, now, planned and rest states for the design round week', () => {
    const m = weekModel(LOADS, plan(DESIGN_WEEK), NOW, TZ, 'km')
    expect(m.days.map((d) => d.state)).toEqual(['rest', 'done', 'rest', 'done', 'rest', 'now', 'planned'])
    expect(m.days[1].km).toBeCloseTo(6.02)
    expect(m.days[5].km).toBe(5)
    expect(m.days[6].km).toBe(16)
    expect(m.days[0].km).toBeNull()
  })

  it('so far and planned total: 13.6 of 34.6 km', () => {
    const m = weekModel(LOADS, plan(DESIGN_WEEK), NOW, TZ, 'km')
    expect(m.soFarM / 1000).toBeCloseTo(13.63, 2)
    expect((m.plannedTotalM ?? 0) / 1000).toBeCloseTo(34.63, 2)
    expect(((m.plannedTotalM ?? 0) / 1000).toFixed(1)).toBe('34.6')
  })

  it('today already run is done, and its plan is not counted twice', () => {
    const m = weekModel([...LOADS, run(21, 5.1)], plan(DESIGN_WEEK), at(2026, 11, 21, 10, 0), TZ, 'km')
    expect(m.days[5].state).toBe('done')
    expect((m.plannedTotalM ?? 0) / 1000).toBeCloseTo(13.63 + 5.1 + 16, 2)
  })

  it('a planned day without a distance makes the planned total null', () => {
    const m = weekModel(LOADS, plan([...DESIGN_WEEK.slice(0, 3), { date: '2026-11-22', kind: 'long' as const }]), NOW, TZ, 'km')
    expect(m.days[6].state).toBe('planned')
    expect(m.days[6].km).toBeNull()
    expect(m.plannedTotalM).toBeNull()
  })

  it('a planned day that passed unrun is a blank rest day', () => {
    const m = weekModel([], plan([{ date: '2026-11-18', kind: 'easy' as const, distanceM: 5000 }, ...DESIGN_WEEK.slice(2)]), NOW, TZ, 'km')
    expect(m.days[2].state).toBe('rest')
    expect(m.days[2].km).toBeNull()
  })

  it('without a plan there is no planned total (the Runs screen)', () => {
    const m = weekModel(LOADS, null, NOW, TZ, 'km')
    expect(m.plannedTotalM).toBeNull()
    expect(m.days.map((d) => d.state)).toEqual(['rest', 'done', 'rest', 'done', 'rest', 'rest', 'rest'])
  })

  it('a plan for next week draws nothing this week', () => {
    const m = weekModel(LOADS, plan(undefined, '2026-11-23'), NOW, TZ, 'km')
    expect(m.plannedTotalM).toBeNull()
    expect(m.days.some((d) => d.state === 'planned' || d.state === 'now')).toBe(false)
  })

  it('without a week list the event itself is the planned day', () => {
    const m = weekModel(LOADS, plan(undefined), NOW, TZ, 'km')
    expect(m.days[5].state).toBe('now')
    expect((m.plannedTotalM ?? 0) / 1000).toBeCloseTo(13.63 + 5, 2)
  })

  it('kilometres become miles when the runner uses miles', () => {
    const m = weekModel(LOADS, null, NOW, TZ, 'mi')
    expect(m.days[1].km).toBeCloseTo(6.02 / 1.609344, 3)
  })

  it('localDate is the local calendar day', () => {
    expect(localDate(at(2026, 11, 22, 0, 30), TZ)).toBe('2026-11-22')
    expect(localDate(at(2026, 11, 22, 0, 30), 0)).toBe('2026-11-21')
  })
})

describe('egg sizes', () => {
  it('3 km and under is 20 px, the week largest is 64 px (at least 15 km)', () => {
    expect(eggHeight(null, 16)).toBe(20)
    expect(eggHeight(2, 16)).toBe(20)
    expect(eggHeight(3, 16)).toBe(20)
    expect(eggHeight(16, 16)).toBe(64)
    expect(eggHeight(15, 8)).toBe(64) // the scale never drops below 15 km
  })

  it('grows with the square root of km', () => {
    const a = eggHeight(5, 16)
    const b = eggHeight(8, 16)
    const c = eggHeight(12, 16)
    expect(a).toBeGreaterThan(20)
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
    expect(c).toBeLessThan(64)
    // a square-root curve is above the straight line between the ends
    expect(b).toBeGreaterThan(20 + (44 * (8 - 3)) / 13)
  })

  it('km over each egg: two decimals when done, whole km when planned', () => {
    expect(eggFigure({ label: 'T', km: 6.02, state: 'done', today: false })).toBe('6.02')
    expect(eggFigure({ label: 'S', km: 5, state: 'now', today: true })).toBe('5')
    expect(eggFigure({ label: 'S', km: 15.9, state: 'planned', today: false })).toBe('16')
    expect(eggFigure({ label: 'M', km: null, state: 'rest', today: false })).toBeNull()
  })
})
