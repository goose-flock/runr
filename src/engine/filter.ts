// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Fix filter, ported from the earlier Runr app. A fix is rejected when its accuracy is bad,
 * its time does not advance, it is a stationary wobble, or it implies an impossible speed.
 */
import { haversine } from './geo'
import type { RejectReason, Sample } from './types'

export interface FilterOptions {
  maxAccuracyM: number
  maxSpeedMps: number
  /** Files carry no accuracy; with this false a null accuracy is accepted instead of rejected. */
  requireAccuracy: boolean
}

export const FILTER_DEFAULTS: FilterOptions = { maxAccuracyM: 40, maxSpeedMps: 12, requireAccuracy: true }

const MIN_STEP_FLOOR_M = 2
const MIN_STEP_CEIL_M = 10
const MIN_STEP_ACCURACY_FACTOR = 0.5
const RAW_DUPLICATE_FLOOR_M = 3
const RAW_DUPLICATE_CEIL_M = 5
const STATIONARY_SPEED_MPS = 0.75

const acc = (s: Pick<Sample, 'accuracy'>): number => (s.accuracy != null && Number.isFinite(s.accuracy) ? s.accuracy : 0)

/** Smallest step that counts as movement for a fix of this accuracy (2 m when sharp, up to 10 m when fuzzy). */
export function adaptiveMinStep(accuracyM: number): number {
  if (!Number.isFinite(accuracyM) || accuracyM <= 0 || accuracyM < 10) return MIN_STEP_FLOOR_M
  return Math.min(MIN_STEP_CEIL_M, MIN_STEP_FLOOR_M + MIN_STEP_ACCURACY_FACTOR * accuracyM)
}

export function adaptiveMinStepForFixes(...fixes: Array<Pick<Sample, 'accuracy'>>): number {
  return adaptiveMinStep(Math.max(0, ...fixes.map(acc)))
}

export type AcceptDecision = { accepted: true } | { accepted: false; reason: RejectReason }

const validSpeed = (v: number | null): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

export function shouldAccept(prev: Sample | null, next: Sample, opts: FilterOptions = FILTER_DEFAULTS): AcceptDecision {
  if (next.accuracy == null || !Number.isFinite(next.accuracy)) {
    if (opts.requireAccuracy) return { accepted: false, reason: 'low-accuracy' }
  } else if (next.accuracy <= 0 || next.accuracy > opts.maxAccuracyM) {
    // Some Android chips report 0 on cold lock; that is garbage too.
    return { accepted: false, reason: 'low-accuracy' }
  }
  if (!prev) return { accepted: true }
  if (next.timestamp <= prev.timestamp) return { accepted: false, reason: 'stale' }

  const dtSec = (next.timestamp - prev.timestamp) / 1000
  const distance = haversine(prev.lat, prev.lon, next.lat, next.lon)
  const worst = Math.max(acc(prev), acc(next))
  const stationaryFloor = Math.max(adaptiveMinStep(worst), Math.min(MIN_STEP_CEIL_M, worst))
  const rawDuplicateFloor = Math.max(RAW_DUPLICATE_FLOOR_M, Math.min(RAW_DUPLICATE_CEIL_M, adaptiveMinStep(worst)))
  const ps = validSpeed(prev.speed)
  const ns = validSpeed(next.speed)

  if (ps !== null && ns !== null && ps < STATIONARY_SPEED_MPS && ns < STATIONARY_SPEED_MPS && distance < stationaryFloor) {
    return { accepted: false, reason: 'duplicate' }
  }
  if (distance < rawDuplicateFloor) return { accepted: false, reason: 'duplicate' }
  if (distance / dtSec > opts.maxSpeedMps) return { accepted: false, reason: 'impossible-speed' }
  return { accepted: true }
}
