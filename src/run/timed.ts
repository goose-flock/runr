// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The clock of a time-only run: no GPS, no service. Checkpointed in `local_kv` under `run.timed`.
 * Pure: every function takes the time.
 */
export interface TimedRun {
  startedAt: number
  /** Closed pauses are [from, to]; the open one has no `to`. */
  pauses: [from: number, to?: number][]
}

export const startTimed = (at: number): TimedRun => ({ startedAt: at, pauses: [] })

export const isTimedPaused = (r: TimedRun): boolean => r.pauses.length > 0 && r.pauses[r.pauses.length - 1][1] === undefined

export function pauseTimed(r: TimedRun, at: number): TimedRun {
  return isTimedPaused(r) ? r : { ...r, pauses: [...r.pauses, [at]] }
}

export function resumeTimed(r: TimedRun, at: number): TimedRun {
  if (!isTimedPaused(r)) return r
  const pauses = r.pauses.slice(0, -1)
  pauses.push([r.pauses[r.pauses.length - 1][0], at])
  return { ...r, pauses }
}

/** Moving time at `now`, ms: the wall time since the start minus every pause (an open pause counts up to `now`). */
export function timedMovingMs(r: TimedRun, now: number): number {
  let paused = 0
  for (const [from, to] of r.pauses) paused += Math.max(0, Math.min(to ?? now, now) - from)
  return Math.max(0, now - r.startedAt - paused)
}
