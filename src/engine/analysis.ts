// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Post-run analysis over a finished track: best efforts, split quality, cardiac drift, walk/jog/run bands.
 * The "readiness" idea from the earlier Runr app (weekly progress, load) lives in readiness.ts.
 * All functions take plain data and return plain data.
 */
import { mean, median, paceSecPerKm, stdev } from './geo'
import type { Split, TrackPoint } from './types'

// ── best efforts (records) ───────────────────────────────────────────────────

export const EFFORT_TARGETS_M = [1000, 1609.344, 3000, 5000, 10000, 21097.5, 42195] as const

export interface BestEffort {
  distanceM: number
  durationMs: number
  /** Cumulative run distance where the best window starts. */
  startDistanceM: number
}

/** Moving time at cumulative distance `d`, interpolated; points must be non-decreasing in distance. */
function timeAtDistance(track: TrackPoint[], d: number, hint: { i: number }): number {
  let i = hint.i
  while (i < track.length - 1 && track[i + 1].distanceM < d) i++
  hint.i = i
  const a = track[i]
  const b = track[Math.min(i + 1, track.length - 1)]
  if (b.distanceM <= a.distanceM) return a.movingMs
  const r = Math.min(1, Math.max(0, (d - a.distanceM) / (b.distanceM - a.distanceM)))
  return a.movingMs + (b.movingMs - a.movingMs) * r
}

/** Fastest contiguous stretch of each target distance, measured in pause-corrected time. */
export function bestEfforts(track: TrackPoint[], targets: readonly number[] = EFFORT_TARGETS_M): BestEffort[] {
  if (track.length < 2) return []
  const total = track[track.length - 1].distanceM
  const out: BestEffort[] = []
  for (const target of targets) {
    if (total < target - 1e-6) continue
    let best: BestEffort | null = null
    const hint = { i: 0 }
    for (let j = 0; j < track.length; j++) {
      const end = track[j]
      if (end.distanceM < target) continue
      const startD = end.distanceM - target
      const dur = end.movingMs - timeAtDistance(track, startD, hint)
      if (dur > 0 && (!best || dur < best.durationMs)) best = { distanceM: target, durationMs: Math.round(dur), startDistanceM: startD }
    }
    if (best) out.push(best)
  }
  return out
}

// ── splits ───────────────────────────────────────────────────────────────────

export type SplitTrend = 'negative' | 'positive' | 'even' | 'single-block'
export type ConsistencyLabel = 'tight' | 'controlled' | 'mixed' | 'choppy' | 'insufficient-data'

export interface SplitQuality {
  trend: SplitTrend
  firstHalfPaceSecPerKm: number | null
  secondHalfPaceSecPerKm: number | null
  /** Second half minus first half, s/km: negative = got faster. */
  deltaSecPerKm: number | null
  consistencySdSec: number | null
  consistencyLabel: ConsistencyLabel
}

const EVEN_TOLERANCE_SEC_KM = 8

export function splitQuality(splits: Split[]): SplitQuality {
  const full = splits.filter((s) => !s.partial && s.paceSecPerKm !== null)
  if (full.length < 2) {
    return { trend: 'single-block', firstHalfPaceSecPerKm: null, secondHalfPaceSecPerKm: null, deltaSecPerKm: null, consistencySdSec: null, consistencyLabel: 'insufficient-data' }
  }
  const half = Math.floor(full.length / 2)
  const first = mean(full.slice(0, half).map((s) => s.paceSecPerKm as number)) as number
  const second = mean(full.slice(full.length - half).map((s) => s.paceSecPerKm as number)) as number
  const delta = second - first
  const sd = stdev(full.map((s) => s.paceSecPerKm as number)) as number
  return {
    trend: delta < -EVEN_TOLERANCE_SEC_KM ? 'negative' : delta > EVEN_TOLERANCE_SEC_KM ? 'positive' : 'even',
    firstHalfPaceSecPerKm: first,
    secondHalfPaceSecPerKm: second,
    deltaSecPerKm: delta,
    consistencySdSec: sd,
    consistencyLabel: sd < 5 ? 'tight' : sd < 10 ? 'controlled' : sd < 20 ? 'mixed' : 'choppy',
  }
}

// ── cardiac drift ────────────────────────────────────────────────────────────

export interface CardiacDrift {
  direction: 'stable' | 'drifting' | 'improving' | 'insufficient-data'
  /** Positive = efficiency (speed per heartbeat rate) fell in the second half. */
  percent: number | null
  firstHalfEfficiency: number | null
  secondHalfEfficiency: number | null
  samples: number
}

const MIN_HR_SAMPLES_PER_HALF = 6
const STABLE_DRIFT_PERCENT = 3

export function cardiacDrift(track: TrackPoint[]): CardiacDrift {
  const withHr = track.filter((p) => p.heartRate != null)
  const none: CardiacDrift = { direction: 'insufficient-data', percent: null, firstHalfEfficiency: null, secondHalfEfficiency: null, samples: withHr.length }
  if (track.length < 2 || withHr.length < MIN_HR_SAMPLES_PER_HALF * 2) return none
  const midMs = track[track.length - 1].movingMs / 2
  const eff = (pts: TrackPoint[]): number | null => {
    const hr = mean(pts.filter((p) => p.heartRate != null).map((p) => p.heartRate as number))
    if (hr === null || pts.length < 2) return null
    const d = pts[pts.length - 1].distanceM - pts[0].distanceM
    const t = (pts[pts.length - 1].movingMs - pts[0].movingMs) / 1000
    return t > 0 && d > 0 ? d / t / hr : null
  }
  const a = track.filter((p) => p.movingMs <= midMs)
  const b = track.filter((p) => p.movingMs >= midMs)
  if (a.filter((p) => p.heartRate != null).length < MIN_HR_SAMPLES_PER_HALF || b.filter((p) => p.heartRate != null).length < MIN_HR_SAMPLES_PER_HALF) return none
  const e1 = eff(a)
  const e2 = eff(b)
  if (e1 === null || e2 === null) return none
  const percent = ((e1 - e2) / e1) * 100
  return {
    direction: percent > STABLE_DRIFT_PERCENT ? 'drifting' : percent < -STABLE_DRIFT_PERCENT ? 'improving' : 'stable',
    percent,
    firstHalfEfficiency: e1,
    secondHalfEfficiency: e2,
    samples: withHr.length,
  }
}

// ── walk / jog / run bands ───────────────────────────────────────────────────

export type MovementBand = 'walk' | 'jog' | 'run'

export interface MovementSegment {
  band: MovementBand
  startIndex: number
  endIndex: number
  distanceM: number
  durationMs: number
  paceSecPerKm: number | null
}

export interface MovementAnalysis {
  segments: MovementSegment[]
  /** Share of distance per band, 0..1. */
  share: Record<MovementBand, number>
}

const LEG_SMOOTHING_RADIUS = 3
const MIN_LEG_M = 1
const MICRO_SEGMENT_M = 35
const MICRO_SEGMENT_MS = 8_000
const bandOf = (kph: number): MovementBand => (kph < 6.5 ? 'walk' : kph < 9.5 ? 'jog' : 'run')

export function movementBands(track: TrackPoint[]): MovementAnalysis | null {
  const legs: Array<{ a: number; b: number; d: number; t: number; kph: number }> = []
  for (let i = 1; i < track.length; i++) {
    const p = track[i - 1]
    const q = track[i]
    if (p.seg !== q.seg) continue
    const d = q.distanceM - p.distanceM
    const t = q.movingMs - p.movingMs
    if (d < MIN_LEG_M || t <= 0) continue
    legs.push({ a: i - 1, b: i, d, t, kph: (d / (t / 1000)) * 3.6 })
  }
  if (!legs.length) return null
  const smooth = legs.map((_, i) => ({
    ...legs[i],
    kph: median(legs.slice(Math.max(0, i - LEG_SMOOTHING_RADIUS), i + LEG_SMOOTHING_RADIUS + 1).map((l) => l.kph)) as number,
  }))
  let segs: MovementSegment[] = []
  for (const l of smooth) {
    const band = bandOf(l.kph)
    const last = segs[segs.length - 1]
    if (last && last.band === band && last.endIndex === l.a) {
      last.endIndex = l.b
      last.distanceM += l.d
      last.durationMs += l.t
    } else {
      segs.push({ band, startIndex: l.a, endIndex: l.b, distanceM: l.d, durationMs: l.t, paceSecPerKm: null })
    }
  }
  // A blip shorter than 35 m or 8 s between two stretches of the same band is the same stretch.
  for (let i = 1; i < segs.length - 1; i++) {
    const s = segs[i]
    const prev = segs[i - 1]
    const next = segs[i + 1]
    if ((s.distanceM < MICRO_SEGMENT_M || s.durationMs < MICRO_SEGMENT_MS) && prev.band === next.band) {
      segs.splice(i - 1, 3, {
        band: prev.band,
        startIndex: prev.startIndex,
        endIndex: next.endIndex,
        distanceM: prev.distanceM + s.distanceM + next.distanceM,
        durationMs: prev.durationMs + s.durationMs + next.durationMs,
        paceSecPerKm: null,
      })
      i = Math.max(0, i - 2)
    }
  }
  segs = segs.map((s) => ({ ...s, paceSecPerKm: paceSecPerKm(s.distanceM, s.durationMs) }))
  const total = segs.reduce((a, s) => a + s.distanceM, 0)
  const share: Record<MovementBand, number> = { walk: 0, jog: 0, run: 0 }
  for (const s of segs) share[s.band] += total > 0 ? s.distanceM / total : 0
  return { segments: segs, share }
}

// ── elevation context ────────────────────────────────────────────────────────

export type Terrain = 'flat' | 'rolling' | 'hilly'

/** Metres climbed per km: under 8 flat, under 20 rolling, else hilly. */
export function classifyTerrain(gainM: number, distanceM: number): Terrain | null {
  if (!(distanceM > 0)) return null
  const perKm = gainM / (distanceM / 1000)
  return perKm < 8 ? 'flat' : perKm < 20 ? 'rolling' : 'hilly'
}
