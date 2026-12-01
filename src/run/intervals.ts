// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlan } from '@goose/flock-events'

type Intervals = NonNullable<RunPlan['intervals']>

/** Where a moving time sits in `{ reps, workSec, restSec }`. */
export interface IntervalPosition {
  /** 1-based rep. */
  rep: number
  reps: number
  phase: 'work' | 'rest'
  /** Ms left in this segment. */
  remainingMs: number
  /** Segment number from 0 (work 0, rest 1, work 2, ...): a change is a lap and a cue. */
  segment: number
  done: boolean
}

/** Length of the whole structure: every rep, with a rest between reps (not after the last one, that is the cool-down walk). */
export function intervalsTotalMs(iv: Intervals): number {
  const reps = Math.max(1, Math.floor(iv.reps))
  return (reps * iv.workSec + (reps - 1) * iv.restSec) * 1000
}

/**
 * Where `movingMs` sits in the plan. `skipMs` is the time skipped by Skip rep: each skip ends the current segment now, so the position
 * moves on by what was left (`skipMs += remainingMs` at the press). The clock inside the plan is `movingMs + skipMs`. Pure.
 * A zero-length rest (restSec 0) is skipped over; after the last rep the position is `done`.
 */
export function intervalPosition(movingMs: number, iv: Intervals, skipMs: number): IntervalPosition {
  const reps = Math.max(1, Math.floor(iv.reps))
  const workMs = Math.max(1, iv.workSec * 1000)
  const restMs = Math.max(0, iv.restSec * 1000)
  const t = Math.max(0, (Number.isFinite(movingMs) ? movingMs : 0) + Math.max(0, skipMs))
  let at = 0
  let segment = 0
  for (let rep = 1; rep <= reps; rep++) {
    if (t < at + workMs) return { rep, reps, phase: 'work', remainingMs: at + workMs - t, segment, done: false }
    at += workMs
    segment++
    if (rep === reps) break
    if (restMs > 0) {
      if (t < at + restMs) return { rep, reps, phase: 'rest', remainingMs: at + restMs - t, segment, done: false }
      at += restMs
      segment++
    }
  }
  return { rep: reps, reps, phase: 'work', remainingMs: 0, segment, done: true }
}
