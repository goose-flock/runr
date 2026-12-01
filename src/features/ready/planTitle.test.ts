// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { planPhrase, planRunName, planStatusLabel, planTitle } from './planTitle'

describe('planTitle', () => {
  it('every kind, in km', () => {
    expect(planTitle({ kind: 'easy', distanceM: 5000 }, 'km')).toBe('Easy 5 km')
    expect(planTitle({ kind: 'easy', durationSec: 1800 }, 'km')).toBe('Easy 30 min')
    expect(planTitle({ kind: 'long', distanceM: 16000 }, 'km')).toBe('Long 16 km')
    expect(planTitle({ kind: 'recovery', durationSec: 1200 }, 'km')).toBe('Recovery 20 min')
    expect(planTitle({ kind: 'tempo', durationSec: 1500 }, 'km')).toBe('Tempo 25 min')
    expect(planTitle({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }, 'km')).toBe('5 × 4 min')
    expect(planTitle({ kind: 'run_walk', durationSec: 1800 }, 'km')).toBe('Run/walk 30 min')
  })
  it('an own target without a kind', () => {
    expect(planTitle({ distanceM: 8000 }, 'km')).toBe('8 km')
    expect(planTitle({ durationSec: 1800 }, 'km')).toBe('30 min')
    expect(planTitle({ description: 'Own target' }, 'km')).toBe('Just run')
  })
  it('distance wins over duration', () => {
    expect(planTitle({ kind: 'easy', distanceM: 5000, durationSec: 1800 }, 'km')).toBe('Easy 5 km')
  })
  it('miles when units is mi, one decimal', () => {
    expect(planTitle({ kind: 'easy', distanceM: 5000 }, 'mi')).toBe('Easy 3.1 mi')
    expect(planTitle({ kind: 'long', distanceM: 16093.44 }, 'mi')).toBe('Long 10 mi')
  })
  it('a fractional km keeps one decimal', () => {
    expect(planTitle({ kind: 'easy', distanceM: 4500 }, 'km')).toBe('Easy 4.5 km')
  })
  it('run/walk set as a target shows its total', () => {
    expect(planTitle({ kind: 'run_walk', intervals: { reps: 10, workSec: 60, restSec: 60 } }, 'km')).toBe('Run/walk 20 min')
  })
  it('seconds-long reps', () => {
    expect(planTitle({ kind: 'intervals', intervals: { reps: 8, workSec: 90, restSec: 90 } }, 'km')).toBe('8 × 90 s')
  })
})

describe('planRunName', () => {
  it('kind words without the number', () => {
    expect(planRunName({ kind: 'long', distanceM: 16000 }, 0, 0)).toBe('Long run')
    expect(planRunName({ kind: 'easy' }, 0, 0)).toBe('Easy run')
    expect(planRunName({ kind: 'intervals' }, 0, 0)).toBe('Intervals')
    expect(planRunName({ kind: 'run_walk' }, 0, 0)).toBe('Run/walk')
  })
  it('no kind: the time of day', () => {
    const morning = Date.UTC(2026, 10, 21, 7, 0, 0)
    expect(planRunName(null, morning, 0)).toBe('Morning run')
    expect(planRunName({ distanceM: 8000 }, morning, 0)).toBe('Morning run')
    expect(planRunName(undefined, morning, 12 * 60)).toBe('Evening run')
  })
})

describe('planStatusLabel', () => {
  it('the status row and the card', () => {
    expect(planStatusLabel({ kind: 'easy', distanceM: 5000 }, 'km')).toBe('EASY · 5 KM')
    expect(planStatusLabel({ kind: 'run_walk', intervals: { reps: 10, workSec: 60, restSec: 60 } }, 'km')).toBe('RUN/WALK · 20 MIN')
    expect(planStatusLabel({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }, 'km')).toBe('5 × 4 MIN')
    expect(planStatusLabel({ distanceM: 8000 }, 'km')).toBe('8 KM')
    expect(planStatusLabel(null, 'km')).toBe('JUST RUN')
    expect(planStatusLabel({ kind: 'tempo' }, 'km')).toBe('TEMPO')
  })
})

describe('planPhrase', () => {
  it('the plan as words in a sentence', () => {
    expect(planPhrase({ kind: 'easy', durationSec: 1800 }, 'km')).toBe('30 min easy')
    expect(planPhrase({ kind: 'long', distanceM: 16000 }, 'km')).toBe('16 km long')
    expect(planPhrase({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }, 'km')).toBe('5 × 4 min')
    expect(planPhrase({ distanceM: 8000 }, 'km')).toBe('8 km')
    expect(planPhrase({ kind: 'tempo' }, 'km')).toBe('tempo')
  })
})
