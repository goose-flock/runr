// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Turn a finished recorder state into the numbers a Run row stores. */
import { bestEfforts, type BestEffort } from './analysis'
import { estimateCaloriesKcal, resolveWeight } from './calories'
import { mean, paceSecPerKm } from './geo'
import { movingMsAt, type RecorderState } from './recorder'
import type { Gap, Lap, RejectReasonCounts, Split, TrackPoint } from './types'

export interface RunSummary {
  v: 1
  startedAt: number
  endedAt: number
  elapsedMs: number
  movingMs: number
  pausedMs: number
  distanceM: number
  avgPaceSecPerKm: number | null
  avgSpeedMps: number | null
  elevationGainM: number
  elevationLossM: number
  minAltitudeM: number | null
  maxAltitudeM: number | null
  avgHeartRate: number | null
  maxHeartRate: number | null
  avgCadence: number | null
  caloriesKcal: number | null
  calorieWeightKg: number
  calorieUsedDefaultWeight: boolean
  splitDistanceM: number
  bestEfforts: BestEffort[]
  laps: Lap[]
  quality: {
    acceptedFixes: number
    rejectedFixes: number
    rejectionCounts: RejectReasonCounts
    gaps: Gap[]
    gapMs: number
    autoPauses: number
    segments: number
  }
  /** Set when the totals came from a file's own header (imports) instead of this engine. */
  declared?: { distanceM?: number; movingMs?: number; elevationGainM?: number; elevationLossM?: number; engineDistanceM: number }
}

export interface FinishedRun {
  summary: RunSummary
  splits: Split[]
  track: TrackPoint[]
}

export interface SummarizeOptions {
  weightKg?: number | null
  /** Averaged steps/min from the step counter (the track only carries per-point cadence from files/sensors). */
  cadenceSpm?: number | null
  /** Header totals from a TCX/FIT file; they win over the engine's, which is kept in `declared.engineDistanceM`. */
  declared?: { distanceM?: number; movingMs?: number; elevationGainM?: number; elevationLossM?: number; cadence?: number }
}

export function summarize(state: RecorderState, opts: SummarizeOptions = {}): FinishedRun {
  const startedAt = state.startedAt ?? 0
  const endedAt = state.finishedAt ?? startedAt
  const engineMoving = movingMsAt(state, endedAt)
  const decl = opts.declared
  const movingMs = decl?.movingMs && decl.movingMs > 0 ? Math.round(decl.movingMs) : engineMoving
  const distanceM = decl?.distanceM && decl.distanceM > 0 ? decl.distanceM : state.distanceM
  const elapsedMs = Math.max(0, endedAt - startedAt)

  const splits = withPartial(state, engineMoving)
  const alts = state.track.map((p) => p.altitude).filter((a): a is number => a != null)
  const hrs = state.track.map((p) => p.heartRate).filter((h): h is number => h != null)
  const cads = state.track.map((p) => p.cadence).filter((c): c is number => c != null)
  const weight = resolveWeight(opts.weightKg)
  const hrAvg = mean(hrs)
  const cadAvg = opts.cadenceSpm ?? decl?.cadence ?? mean(cads)

  const summary: RunSummary = {
    v: 1,
    startedAt,
    endedAt,
    elapsedMs,
    movingMs,
    pausedMs: Math.max(0, elapsedMs - movingMs),
    distanceM,
    avgPaceSecPerKm: paceSecPerKm(distanceM, movingMs),
    avgSpeedMps: movingMs > 0 ? distanceM / (movingMs / 1000) : null,
    elevationGainM: Math.round(decl?.elevationGainM ?? state.elevation.gain),
    elevationLossM: Math.round(decl?.elevationLossM ?? state.elevation.loss),
    minAltitudeM: alts.length ? Math.round(Math.min(...alts)) : null,
    maxAltitudeM: alts.length ? Math.round(Math.max(...alts)) : null,
    avgHeartRate: hrAvg === null ? null : Math.round(hrAvg),
    maxHeartRate: hrs.length ? Math.max(...hrs) : null,
    avgCadence: cadAvg === null || cadAvg === undefined ? null : Math.round(cadAvg),
    caloriesKcal: estimateCaloriesKcal(distanceM, movingMs, weight.weightKg),
    calorieWeightKg: weight.weightKg,
    calorieUsedDefaultWeight: weight.usedDefault,
    splitDistanceM: state.config.splitDistanceM,
    bestEfforts: bestEfforts(state.track),
    laps: state.laps,
    quality: {
      acceptedFixes: state.acceptedFixes,
      rejectedFixes: state.rejectedFixes,
      rejectionCounts: state.rejectionCounts,
      gaps: state.gaps,
      gapMs: state.gaps.reduce((a, g) => a + (g.endedAt - g.startedAt), 0),
      autoPauses: state.autoPauseCount,
      segments: state.seg + 1,
    },
  }
  if (decl && (decl.distanceM || decl.movingMs || decl.elevationGainM != null)) {
    summary.declared = { ...decl, engineDistanceM: state.distanceM }
  }
  return { summary, splits, track: state.track }
}

/** Completed splits plus the trailing partial one (dropped under minPartialSplitM). */
function withPartial(state: RecorderState, movingMs: number): Split[] {
  const last = state.splits[state.splits.length - 1]
  const lastD = last?.endDistanceM ?? 0
  const lastT = last?.endMovingMs ?? 0
  const restD = state.distanceM - lastD
  const restT = movingMs - lastT
  if (restD < state.config.minPartialSplitM || restT <= 0) return state.splits
  return [
    ...state.splits,
    {
      index: state.splits.length + 1,
      distanceM: restD,
      durationMs: restT,
      paceSecPerKm: paceSecPerKm(restD, restT),
      endMovingMs: movingMs,
      endDistanceM: state.distanceM,
      partial: true,
    },
  ]
}
