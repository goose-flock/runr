// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { intervalPosition, intervalsTotalMs } from './intervals'

const iv = { reps: 5, workSec: 240, restSec: 120 }

describe('intervalPosition', () => {
  it('starts on rep 1, work', () => {
    expect(intervalPosition(0, iv, 0)).toEqual({ rep: 1, reps: 5, phase: 'work', remainingMs: 240_000, segment: 0, done: false })
    expect(intervalPosition(100_000, iv, 0).remainingMs).toBe(140_000)
  })
  it('moves to the rest and the next rep at each boundary', () => {
    expect(intervalPosition(240_000, iv, 0)).toMatchObject({ rep: 1, phase: 'rest', segment: 1, remainingMs: 120_000 })
    expect(intervalPosition(359_999, iv, 0)).toMatchObject({ rep: 1, phase: 'rest', segment: 1 })
    expect(intervalPosition(360_000, iv, 0)).toMatchObject({ rep: 2, phase: 'work', segment: 2, remainingMs: 240_000 })
  })
  it('the third rep is segment 4; the last rep is segment 8', () => {
    expect(intervalPosition(720_000, iv, 0)).toMatchObject({ rep: 3, phase: 'work', segment: 4 })
    expect(intervalPosition(1_440_000, iv, 0)).toMatchObject({ rep: 5, phase: 'work', segment: 8 })
  })
  it('is done after the last rep, with no trailing rest', () => {
    const total = intervalsTotalMs(iv)
    expect(total).toBe((5 * 240 + 4 * 120) * 1000)
    expect(intervalPosition(total, iv, 0)).toMatchObject({ rep: 5, done: true, remainingMs: 0, segment: 9 })
    expect(intervalPosition(total + 600_000, iv, 0).done).toBe(true)
  })
  it('skip rep moves the clock on by what was left', () => {
    // 100 s into rep 1, skip: 140 s left -> skipMs 140_000 -> the position is the start of the rest
    const skipMs = 140_000
    expect(intervalPosition(100_000, iv, skipMs)).toMatchObject({ rep: 1, phase: 'rest', segment: 1, remainingMs: 120_000 })
    // two seconds later the rest has 118 s left
    expect(intervalPosition(102_000, iv, skipMs).remainingMs).toBe(118_000)
  })
  it('run/walk 1 min and 1 min, ten times', () => {
    const rw = { reps: 10, workSec: 60, restSec: 60 }
    expect(intervalPosition(65_000, rw, 0)).toMatchObject({ rep: 1, phase: 'rest' })
    expect(intervalPosition(125_000, rw, 0)).toMatchObject({ rep: 2, phase: 'work' })
    expect(intervalPosition(19 * 60_000, rw, 0).done).toBe(true)
  })
  it('a zero rest runs rep into rep', () => {
    const none = { reps: 3, workSec: 60, restSec: 0 }
    expect(intervalPosition(60_000, none, 0)).toMatchObject({ rep: 2, phase: 'work' })
    expect(intervalPosition(180_000, none, 0).done).toBe(true)
  })
})
