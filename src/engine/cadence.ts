// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Step counting from the accelerometer, ported from the earlier Runr app. */
export interface AccelSample {
  x: number
  y: number
  z: number
  timestamp: number
}

export interface CadenceState {
  stepCount: number
  baseline: number | null
  wasAbove: boolean
  lastStepAt: number | null
}

export const INITIAL_CADENCE: CadenceState = { stepCount: 0, baseline: null, wasAbove: false, lastStepAt: null }

const BASELINE_ALPHA = 0.1
const STEP_THRESHOLD = 1.2
const MIN_STEP_INTERVAL_MS = 220

export function advanceCadence(state: CadenceState, a: AccelSample): CadenceState {
  const mag = Math.sqrt(a.x ** 2 + a.y ** 2 + a.z ** 2)
  const baseline = state.baseline ?? mag
  const above = mag - baseline >= STEP_THRESHOLD
  const step = above && !state.wasAbove && (state.lastStepAt === null || a.timestamp - state.lastStepAt >= MIN_STEP_INTERVAL_MS)
  return {
    stepCount: state.stepCount + (step ? 1 : 0),
    baseline: state.baseline === null ? mag : baseline + (mag - baseline) * BASELINE_ALPHA,
    wasAbove: above,
    lastStepAt: step ? a.timestamp : state.lastStepAt,
  }
}

export function cadenceSpm(stepCount: number, movingMs: number): number | null {
  if (!(stepCount > 0) || !(movingMs > 0)) return null
  return Math.round((stepCount * 60_000) / movingMs)
}
