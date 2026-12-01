// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Target-pace alert with a sustain window, ported from the earlier Runr app. */
export const PACE_TOLERANCE = 0.1
export const PACE_SUSTAIN_MS = 15_000

export type PaceDirection = 'fast' | 'slow'

export interface PaceAlertState {
  candidate: PaceDirection | null
  since: number | null
  active: PaceDirection | null
}

export const INITIAL_PACE_ALERT: PaceAlertState = { candidate: null, since: null, active: null }

export function paceDirection(current: number | null, target: number | null | undefined, tolerance = PACE_TOLERANCE): PaceDirection | null {
  if (current == null || target == null || !(target > 0) || !Number.isFinite(current)) return null
  if (current < target * (1 - tolerance)) return 'fast'
  if (current > target * (1 + tolerance)) return 'slow'
  return null
}

/** Returns the new state and, when a deviation has just been sustained long enough, the direction to announce. */
export function advancePaceAlert(
  state: PaceAlertState,
  at: number,
  current: number | null,
  target: number | null | undefined,
  opts: { tolerance?: number; sustainMs?: number } = {},
): { state: PaceAlertState; announce: PaceDirection | null } {
  const dir = paceDirection(current, target, opts.tolerance)
  if (dir === null) return { state: INITIAL_PACE_ALERT, announce: null }
  if (state.candidate !== dir) return { state: { candidate: dir, since: at, active: null }, announce: null }
  if (state.active === dir) return { state, announce: null }
  if (at - (state.since ?? at) >= (opts.sustainMs ?? PACE_SUSTAIN_MS)) return { state: { ...state, active: dir }, announce: dir }
  return { state, announce: null }
}
