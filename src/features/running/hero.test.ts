// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { canPromote, defaultHero, heroFor, heroKey } from './hero'

const base = { timed: false, gps: 'ok' as const, remembered: null }

describe('heroFor', () => {
  it('intervals and run/walk: the rep countdown', () => {
    expect(heroFor({ ...base, plan: { kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } } })).toBe('rep')
    expect(heroFor({ ...base, plan: { kind: 'run_walk', intervals: { reps: 10, workSec: 60, restSec: 60 } } })).toBe('rep')
  })
  it('a distance target: distance. A time target: time. Just run: distance', () => {
    expect(heroFor({ ...base, plan: { kind: 'easy', distanceM: 5000 } })).toBe('distance')
    expect(heroFor({ ...base, plan: { durationSec: 1800 } })).toBe('time')
    expect(heroFor({ ...base, plan: null })).toBe('distance')
  })
  it('a time-only run, and a GPS silence, location off or stopped: time', () => {
    expect(heroFor({ ...base, plan: { distanceM: 5000 }, timed: true })).toBe('time')
    for (const gps of ['silence', 'off', 'stopped'] as const) expect(heroFor({ ...base, plan: { distanceM: 5000 }, gps })).toBe('time')
    // locking is not an override
    expect(heroFor({ ...base, plan: { distanceM: 5000 }, gps: 'locking' })).toBe('distance')
  })
  it('the override beats a remembered choice and does not need it', () => {
    expect(heroFor({ ...base, plan: { distanceM: 5000 }, gps: 'silence', remembered: 'distance' })).toBe('time')
    // GPS back: the remembered choice is untouched
    expect(heroFor({ ...base, plan: { distanceM: 5000 }, gps: 'ok', remembered: 'time' })).toBe('time')
  })
  it('a remembered choice wins over the default of the shape', () => {
    expect(heroFor({ ...base, plan: { distanceM: 5000 }, remembered: 'time' })).toBe('time')
    expect(heroFor({ ...base, plan: null, remembered: 'time' })).toBe('time')
    expect(heroFor({ ...base, plan: { kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }, remembered: 'time' })).toBe('time')
  })
  it('a remembered rep countdown is ignored when the run has none', () => {
    expect(heroFor({ ...base, plan: { distanceM: 5000 }, remembered: 'rep' })).toBe('distance')
    expect(canPromote({ distanceM: 5000 }, 'rep')).toBe(false)
    expect(canPromote({ kind: 'run_walk' }, 'rep')).toBe(true)
  })
})

describe('heroKey and defaultHero', () => {
  it('names the run shape', () => {
    expect(heroKey({ kind: 'intervals' })).toBe('intervals')
    expect(heroKey({ intervals: { reps: 2, workSec: 1, restSec: 1 } })).toBe('intervals')
    expect(heroKey({ distanceM: 1 })).toBe('distance')
    expect(heroKey({ durationSec: 1 })).toBe('time')
    expect(heroKey(null)).toBe('free')
    expect(defaultHero(null)).toBe('distance')
  })
})
