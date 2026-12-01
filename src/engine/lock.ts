// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Start-up GPS lock, ported from the earlier Runr app: a run starts only after
 * 3 consecutive fixes of 20 m accuracy or better that sit within max(15 m, 1.5 x accuracy) of each other.
 * After 90 s the bar drops to 35 m accuracy so a bad-sky start is not stuck forever.
 */
import { haversine } from './geo'
import type { Sample } from './types'

export interface LockOptions {
  fixesRequired: number
  maxAccuracyM: number
  stabilityFloorM: number
  accuracyMultiplier: number
  fallbackAfterMs: number
  fallbackMaxAccuracyM: number
}

export const LOCK_DEFAULTS: LockOptions = {
  fixesRequired: 3,
  maxAccuracyM: 20,
  stabilityFloorM: 15,
  accuracyMultiplier: 1.5,
  fallbackAfterMs: 90_000,
  fallbackMaxAccuracyM: 35,
}

export interface LockState {
  consecutive: number
  last: Sample | null
}

export const INITIAL_LOCK: LockState = { consecutive: 0, last: null }

export function advanceLock(state: LockState, next: Sample, opts: LockOptions = LOCK_DEFAULTS): { ready: boolean; state: LockState } {
  const a = next.accuracy
  if (a == null || a <= 0 || a > opts.maxAccuracyM) return { ready: false, state: INITIAL_LOCK }
  const prev = state.last
  if (!prev) return { ready: opts.fixesRequired <= 1, state: { consecutive: 1, last: next } }
  if (next.timestamp <= prev.timestamp) return { ready: false, state }
  const radius = Math.max(opts.stabilityFloorM, Math.max(prev.accuracy ?? 0, a) * opts.accuracyMultiplier)
  const consecutive = haversine(prev.lat, prev.lon, next.lat, next.lon) <= radius ? state.consecutive + 1 : 1
  return { ready: consecutive >= opts.fixesRequired, state: { consecutive, last: next } }
}

/** True when the user has waited long enough that a 35 m fix is better than none. */
export function shouldForceLock(waitedMs: number, next: Sample, opts: LockOptions = LOCK_DEFAULTS): boolean {
  return waitedMs >= opts.fallbackAfterMs && next.accuracy != null && next.accuracy > 0 && next.accuracy <= opts.fallbackMaxAccuracyM
}
