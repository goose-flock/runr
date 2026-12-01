// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { INITIAL_ELEVATION, stepElevation } from '../../engine/elevation'
import { paceSecPerKm } from '../../engine/geo'
import { createRecorder, DEFAULT_CONFIG } from '../../engine/recorder'
import { summarize, type FinishedRun } from '../../engine/summary'
import type { Split, TrackPoint } from '../../engine/types'

/** How far back from the end the new end may go, and never before half the run. */
export const TRIM_WINDOW_MS = 30 * 60_000

/** Trim end for the run you forgot to stop: the stored track up to `endAt`. The track is already
 *  filtered (and its distance and moving time were measured with the doppler speed the points no longer carry), so it is NOT replayed
 *  through the engine again: the summary is rebuilt from the points' own cumulative `distanceM` and `movingMs`, and the splits are
 *  re-cut from those. Trimming at or after the last point therefore gives the run's own distance and time. Pure; the caller writes it
 *  with `runs.replaceFinished(id, finished)`. */
export function trimFinished(
  track: TrackPoint[],
  endAt: number,
  opts: { weightKg?: number | null; splitDistanceM?: number } = {},
): FinishedRun {
  const kept = track.filter((p) => p.timestamp <= endAt)
  if (kept.length < 2) throw new Error('Nothing is left of the run at that end')
  const first = kept[0]
  const last = kept[kept.length - 1]
  const splitDistanceM = opts.splitDistanceM ?? DEFAULT_CONFIG.splitDistanceM
  const startedAt = first.timestamp - first.movingMs
  const endedAt = Math.min(endAt, track[track.length - 1].timestamp)
  const state = createRecorder({ splitDistanceM })
  state.phase = 'finished'
  state.startedAt = startedAt
  state.finishedAt = endedAt
  state.pausedMs = Math.max(0, endedAt - startedAt - last.movingMs)
  state.seg = last.seg
  state.distanceM = last.distanceM
  state.acceptedFixes = kept.length
  state.track = kept
  state.splits = splitsOf(kept, splitDistanceM)
  state.elevation = kept.reduce((e, p) => stepElevation(e, p.altitude), INITIAL_ELEVATION)
  return summarize(state, { weightKg: opts.weightKg })
}

/** Whole splits from the points' cumulative distance and moving time (linear between points, like the recorder's own interpolation). */
function splitsOf(track: readonly TrackPoint[], splitDistanceM: number): Split[] {
  const out: Split[] = []
  let prevD = 0
  let prevM = 0
  let next = splitDistanceM
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1]
    const b = track[i]
    while (b.distanceM >= next && b.distanceM > a.distanceM) {
      const f = (next - a.distanceM) / (b.distanceM - a.distanceM)
      const m = Math.round(a.movingMs + f * (b.movingMs - a.movingMs))
      out.push({ index: out.length + 1, distanceM: next - prevD, durationMs: m - prevM, paceSecPerKm: paceSecPerKm(next - prevD, m - prevM), endMovingMs: m, endDistanceM: next, partial: false })
      prevD = next
      prevM = m
      next += splitDistanceM
    }
  }
  return out
}

/** The track indexes the new end may sit on: the last 30 minutes, and never before half the run's moving time. Null when the run is too short to trim. */
export function trimRange(track: readonly TrackPoint[]): { min: number; max: number } | null {
  if (track.length < 3) return null
  const last = track[track.length - 1]
  const earliest = last.timestamp - TRIM_WINDOW_MS
  const half = last.movingMs / 2
  const max = track.length - 1
  let min = max
  for (let i = 0; i <= max; i++) {
    if (track[i].timestamp >= earliest && track[i].movingMs >= half) {
      min = i
      break
    }
  }
  return min >= max ? null : { min, max }
}

/** The index nearest to `track[idx].timestamp + deltaMin minutes`, kept inside `trimRange`. */
export function stepEnd(track: readonly TrackPoint[], idx: number, deltaMin: number): number {
  const range = trimRange(track)
  if (!range) return track.length - 1
  const target = track[Math.min(Math.max(idx, 0), track.length - 1)].timestamp + deltaMin * 60_000
  let best = idx
  let bestGap = Infinity
  for (let i = range.min; i <= range.max; i++) {
    const gap = Math.abs(track[i].timestamp - target)
    if (gap < bestGap) {
      bestGap = gap
      best = i
    }
  }
  // A step must always move when there is room (a sparse track can have its nearest point be the current one).
  if (best === idx) {
    const next = deltaMin < 0 ? Math.max(range.min, idx - 1) : Math.min(range.max, idx + 1)
    return next
  }
  return best
}
