// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunPlan } from '@goose/flock-events'
import { targetPlan } from './plan'
import {
  choiceWords,
  defaultDraft,
  draftFromChoice,
  draftToChoice,
  OTHER,
  rangeText,
  stepPace,
  usualPaceRange,
  type Draft,
} from './presets'

const REPR_EASY: RunPlan = { ref: 'coach:2026-11-21', description: 'Easy run', kind: 'easy', distanceM: 5000, durationSec: 1800, zone: 2, paceRangeSecPerKm: [390, 420] }

describe('targetPlan', () => {
  it('time -> durationSec', () => {
    expect(targetPlan({ kind: 'time', durationSec: 1800 }, null, null)).toEqual({ durationSec: 1800 })
  })

  it('distance -> distanceM', () => {
    expect(targetPlan({ kind: 'distance', distanceM: 8000 }, null, null)).toEqual({ distanceM: 8000 })
  })

  it('run/walk -> kind run_walk with intervals and the total duration', () => {
    expect(targetPlan({ kind: 'run_walk', reps: 8, runSec: 120, walkSec: 60 }, null, null)).toEqual({
      kind: 'run_walk',
      intervals: { reps: 8, workSec: 120, restSec: 60 },
      durationSec: 1440,
    })
  })

  it('"Other" values (any number) come out as plain seconds and metres', () => {
    expect(targetPlan({ kind: 'time', durationSec: 40 * 60 }, null, null).durationSec).toBe(2400)
    expect(targetPlan({ kind: 'distance', distanceM: 7000 }, null, null).distanceM).toBe(7000)
    expect(targetPlan({ kind: 'run_walk', reps: 5, runSec: 180, walkSec: 90 }, null, null).intervals).toEqual({ reps: 5, workSec: 180, restSec: 90 })
  })

  it('the pace range travels only with the switch on', () => {
    expect(targetPlan({ kind: 'distance', distanceM: 5000 }, null, null)).not.toHaveProperty('paceRangeSecPerKm')
    expect(targetPlan({ kind: 'distance', distanceM: 5000 }, null, [390, 420]).paceRangeSecPerKm).toEqual([390, 420])
  })

  it("over a Repr plan for today it keeps the ref and says 'Own target', and none of Repr's other fields", () => {
    const p = targetPlan({ kind: 'distance', distanceM: 8000 }, REPR_EASY, null)
    expect(p).toEqual({ distanceM: 8000, ref: 'coach:2026-11-21', description: 'Own target' })
    expect(p).not.toHaveProperty('kind')
    expect(p).not.toHaveProperty('zone')
    expect(p).not.toHaveProperty('programDayId')
  })

  it('a plan without a ref (an earlier own target) adds neither ref nor description', () => {
    const p = targetPlan({ kind: 'time', durationSec: 1200 }, { durationSec: 1800 }, null)
    expect(p).toEqual({ durationSec: 1200 })
  })
})

describe('draft and presets', () => {
  const d = (over: Partial<Draft>): Draft => ({ ...defaultDraft('km'), ...over })

  it('starts on Distance 5 km', () => {
    expect(draftToChoice(defaultDraft('km'), 'km')).toEqual({ kind: 'distance', distanceM: 5000 })
  })

  it('presets in miles are miles', () => {
    expect(draftToChoice(d({ choice: { ...defaultDraft('mi').choice, distance: '3' } }), 'mi')).toEqual({ kind: 'distance', distanceM: 4828 })
  })

  it('time presets and run/walk presets', () => {
    expect(draftToChoice(d({ mode: 'time', choice: { ...defaultDraft('km').choice, time: '45' } }), 'km')).toEqual({ kind: 'time', durationSec: 2700 })
    expect(draftToChoice(d({ mode: 'run_walk', choice: { ...defaultDraft('km').choice, run_walk: '4-1-6' } }), 'km')).toEqual({ kind: 'run_walk', reps: 6, runSec: 240, walkSec: 60 })
  })

  it('Other: a typed number, a comma works, nonsense gives no choice', () => {
    const other = { ...defaultDraft('km').choice, distance: OTHER, time: OTHER, run_walk: OTHER }
    expect(draftToChoice(d({ choice: other, distance: '7,5' }), 'km')).toEqual({ kind: 'distance', distanceM: 7500 })
    expect(draftToChoice(d({ choice: other, distance: '' }), 'km')).toBeNull()
    expect(draftToChoice(d({ choice: other, distance: 'abc' }), 'km')).toBeNull()
    expect(draftToChoice(d({ choice: other, distance: '0' }), 'km')).toBeNull()
    expect(draftToChoice(d({ choice: other, distance: '500' }), 'km')).toBeNull()
    expect(draftToChoice(d({ mode: 'time', choice: other, timeMin: '40' }), 'km')).toEqual({ kind: 'time', durationSec: 2400 })
    expect(draftToChoice(d({ mode: 'time', choice: other, timeMin: '-5' }), 'km')).toBeNull()
  })

  it('Other run/walk needs run, walk and a whole number of repeats', () => {
    const other = { ...defaultDraft('km').choice, run_walk: OTHER }
    expect(draftToChoice(d({ mode: 'run_walk', choice: other, runMin: '3', walkMin: '1', reps: '8' }), 'km')).toEqual({ kind: 'run_walk', reps: 8, runSec: 180, walkSec: 60 })
    expect(draftToChoice(d({ mode: 'run_walk', choice: other, runMin: '3', walkMin: '1', reps: '2.5' }), 'km')).toBeNull()
    expect(draftToChoice(d({ mode: 'run_walk', choice: other, runMin: '3', walkMin: '', reps: '8' }), 'km')).toBeNull()
  })

  it('the last choice is remembered: a preset comes back as the preset, anything else as Other', () => {
    expect(draftFromChoice({ kind: 'distance', distanceM: 8000 }, 'km').choice.distance).toBe('8')
    const odd = draftFromChoice({ kind: 'distance', distanceM: 7000 }, 'km')
    expect(odd.choice.distance).toBe(OTHER)
    expect(draftToChoice(odd, 'km')).toEqual({ kind: 'distance', distanceM: 7000 })
    expect(draftFromChoice({ kind: 'time', durationSec: 1800 }, 'km').choice.time).toBe('30')
    const t = draftFromChoice({ kind: 'time', durationSec: 2400 }, 'km')
    expect(draftToChoice(t, 'km')).toEqual({ kind: 'time', durationSec: 2400 })
    const rw = draftFromChoice({ kind: 'run_walk', reps: 8, runSec: 120, walkSec: 60 }, 'km')
    expect(rw.mode).toBe('run_walk')
    expect(rw.choice.run_walk).toBe('2-1-8')
    const rw2 = draftFromChoice({ kind: 'run_walk', reps: 5, runSec: 180, walkSec: 90 }, 'km')
    expect(draftToChoice(rw2, 'km')).toEqual({ kind: 'run_walk', reps: 5, runSec: 180, walkSec: 90 })
  })

  it('the slab figure says what it will start', () => {
    expect(choiceWords({ kind: 'distance', distanceM: 8000 }, 'km')).toBe('8 km')
    expect(choiceWords({ kind: 'distance', distanceM: 7500 }, 'km')).toBe('7.5 km')
    expect(choiceWords({ kind: 'distance', distanceM: 8046.72 }, 'mi')).toBe('5 mi')
    expect(choiceWords({ kind: 'time', durationSec: 2700 }, 'km')).toBe('45 min')
    expect(choiceWords({ kind: 'run_walk', reps: 8, runSec: 120, walkSec: 60 }, 'km')).toBe('Run 2 · walk 1 × 8')
  })
})

describe('the pace alert range', () => {
  it('from your last 10 runs: the median, rounded to 5 s, plus and minus 15 s', () => {
    // 411 -> 410: median of the ten is (405 + 412) / 2 = 408.5 -> 410
    const paces = [400, 405, 412, 420, 395, 430, 415, 408, 402, 425]
    expect(usualPaceRange(paces)).toEqual([395, 425])
  })

  it('only the newest 10 count', () => {
    const paces = [...Array(10).fill(360), ...Array(20).fill(600)]
    expect(usualPaceRange(paces)).toEqual([345, 375])
  })

  it('absent under 3 runs, and runs without a pace do not count', () => {
    expect(usualPaceRange([])).toBeNull()
    expect(usualPaceRange([400, 410])).toBeNull()
    expect(usualPaceRange([400, 410, null, undefined])).toBeNull()
    expect(usualPaceRange([400, 410, 420])).toEqual([395, 425])
  })

  it('ignores absurd paces (a stopped clock, a bike ride)', () => {
    expect(usualPaceRange([400, 410, 420, 20, 5000])).toEqual([395, 425])
  })

  it('steps one end by 5 s and the ends never cross', () => {
    expect(stepPace([390, 420], 0, -5, 'km')).toEqual([385, 420])
    expect(stepPace([390, 420], 1, 5, 'km')).toEqual([390, 425])
    expect(stepPace([390, 395], 0, 5, 'km')).toEqual([390, 395])
    expect(stepPace([390, 395], 1, -5, 'km')).toEqual([390, 395])
  })

  it('steps in the runner\'s unit: 5 s per mile', () => {
    const r = stepPace([390, 420], 1, 5, 'mi')
    expect(Math.round(r[1] * 1.609344)).toBe(Math.round(420 * 1.609344) + 5)
  })

  it('writes the range for the figure', () => {
    expect(rangeText([390, 420], 'km')).toBe('6:30–7:00')
    expect(rangeText([390, 420], 'mi')).toBe('10:28–11:16')
  })
})
