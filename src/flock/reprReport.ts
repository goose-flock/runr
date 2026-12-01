// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Report a finished run back to Repr.
 *
 * `buildReprReport(run)` returns exactly the argument Repr's `SessionRepo.importExternal` takes
 * (`ExternalSessionInput` in Repr's session repo): source "runr", externalId = the run id, one
 * exercise (Repr's built-in "Run", measurement type distance_and_duration) with one completed work set holding
 * the distance and the pause-corrected duration. Repr derives the pace PR from that set (distance >= 1 km),
 * so the whole run is ONE set on purpose: a set per km would turn every run's fastest km into a pace PR and a
 * 1 km "distance PR".
 *
 * `buildRunCompletedEvent(run)` wraps that in the flock event envelope (docs/flock-events.md) with the extras
 * Repr's session model has no place for (splits, elevation, heart rate, what the plan asked for).
 */
import {
  bindRunExercise,
  decodePayload,
  encodePayload,
  EVENT_RUN_COMPLETED,
  REPR_RUN_EXERCISE_ID,
  runCompletedId,
  RUNR_SOURCE,
  validateRunCompleted,
  type ExternalSessionInput,
  type Feel as ReprFeel,
  type RunCompletedEvent,
} from '@goose/flock-events'
import { defaultRunName } from '../engine/naming'
import type { Feel, Run } from '../data/repo/run'

// ── the contract lives in @goose/flock-events; the builders below stay runr's ────────────────────

export { bindRunExercise, EVENT_RUN_COMPLETED, REPR_RUN_EXERCISE_ID, validateRunCompleted }
export type { ReprFeel, RunCompletedEvent }
/** Repr's `ExternalSessionInput` (what `SessionRepo.importExternal` takes). */
export type ReprExternalSessionInput = ExternalSessionInput

export const REPORT_SOURCE = RUNR_SOURCE

/** The fields of a stored run the report needs (a `Run` from RunRepo satisfies this). */
export type ReportableRun = Pick<Run, 'id' | 'name' | 'startedAt' | 'elapsedMs' | 'movingMs' | 'distanceM' | 'feel' | 'rpe' | 'notes' | 'programDayId'> &
  Partial<Pick<Run, 'summary' | 'splits' | 'plan'>>

const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`

function setNote(run: ReportableRun): string {
  const parts = [`${(run.distanceM / 1000).toFixed(2)} km`]
  if (run.summary?.avgPaceSecPerKm) parts.push(`${mmss(run.summary.avgPaceSecPerKm)}/km`)
  if (run.summary && run.summary.elevationGainM > 0) parts.push(`+${run.summary.elevationGainM} m`)
  if (run.summary?.avgHeartRate) parts.push(`${run.summary.avgHeartRate} bpm`)
  return parts.join(' · ')
}

/** Callers MUST pass `tzOffsetMin` (minutes east of UTC, the device zone); it defaults to UTC, which names a local night run by UTC time of day.
 *  Null when there is nothing to report (no distance or no time): Repr would store an empty run. */
export function buildReprReport(run: ReportableRun, opts: { tzOffsetMin?: number } = {}): ReprExternalSessionInput | null {
  if (!(run.distanceM > 0) || !(run.movingMs > 0)) return null
  const movingSec = Math.max(1, Math.round(run.movingMs / 1000))
  const input: ReprExternalSessionInput = {
    source: REPORT_SOURCE,
    externalId: run.id,
    name: run.name || defaultRunName(run.startedAt, opts.tzOffsetMin ?? 0),
    startedAt: run.startedAt,
    // Session length in Repr = wall time from start to finish (pauses included); the set carries moving time.
    durationSec: Math.max(movingSec, Math.round(run.elapsedMs / 1000)),
    exercises: [
      {
        exerciseId: REPR_RUN_EXERCISE_ID,
        sets: [
          {
            kind: 'work',
            distanceM: Math.round(run.distanceM),
            durationSec: movingSec,
            ...(run.rpe ? { rpe: run.rpe } : {}),
            note: setNote(run),
          },
        ],
      },
    ],
  }
  if (run.programDayId) input.programDayId = run.programDayId
  if (run.feel) input.feel = run.feel satisfies Feel
  if (run.notes) input.notes = run.notes
  return input
}

// ── the flock event ──────────────────────────────────────────────────────────

export function buildRunCompletedEvent(run: ReportableRun, now: number, opts: { tzOffsetMin?: number } = {}): RunCompletedEvent | null {
  const session = buildReprReport(run, opts)
  if (!session) return null
  const event: RunCompletedEvent = {
    v: 1,
    type: EVENT_RUN_COMPLETED,
    id: runCompletedId(run.id),
    source: RUNR_SOURCE,
    issuedAt: now,
    session,
    run: {
      id: run.id,
      distanceM: Math.round(run.distanceM),
      movingSec: Math.round(run.movingMs / 1000),
      elapsedSec: Math.round(run.elapsedMs / 1000),
      avgPaceSecPerKm: run.summary?.avgPaceSecPerKm ?? null,
      elevationGainM: run.summary?.elevationGainM ?? null,
      avgHeartRate: run.summary?.avgHeartRate ?? null,
      caloriesKcal: run.summary?.caloriesKcal ?? null,
      splits: (run.splits ?? []).map((s) => ({ index: s.index, distanceM: Math.round(s.distanceM), durationSec: Math.round(s.durationMs / 1000), paceSecPerKm: s.paceSecPerKm })),
    },
  }
  if (run.plan) event.run.planned = run.plan
  return event
}

// ── transport helper (see docs/flock-events.md) ─────────────────────────────

/** The `?e=` payload: base64url(UTF-8 JSON), the flock codec. An event over the deep-link size limit (an ultra with
 *  hundreds of splits) is sent without its splits; Repr's session needs none of them. */
export function encodeEvent(event: RunCompletedEvent): string {
  const full = encodePayload(event)
  if (full.ok) return full.payload
  const slim = encodePayload({ ...event, run: { ...event.run, splits: [] } })
  if (slim.ok) return slim.payload
  throw new Error('run event too large for a deep link')
}

export function decodeEvent(text: string): unknown {
  return decodePayload(text)
}

/** `repr://runr/report?e=` is the fallback transport, used only on an explicit "Send to Repr" tap. */
export const reprDeepLink = (event: RunCompletedEvent): string => `repr://runr/report?e=${encodeEvent(event)}`
