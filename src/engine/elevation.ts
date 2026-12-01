// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Elevation gain and loss. Phone altitude is noisy, so the earlier app's 5 m hysteresis is kept (a change counts only
 * once it is 5 m away from the last stable altitude). v2 adds a median-of-5 despike in front of it (on a 1.5 m-noise
 * synthetic hill run: raw 106 m of 'gain', median-of-3 34 m, median-of-5 21 m, truth 20 m). One step function serves both the live recorder and whole-track summaries.
 */
import { median } from './geo'

export const ELEVATION_NOISE_FLOOR_M = 5

export interface ElevationState {
  /** Last five raw altitudes, for the despike. */
  recent: number[]
  stable: number | null
  gain: number
  loss: number
}

export const INITIAL_ELEVATION: ElevationState = { recent: [], stable: null, gain: 0, loss: 0 }

export function stepElevation(state: ElevationState, altitude: number | null): ElevationState {
  if (altitude == null || !Number.isFinite(altitude)) return state
  const recent = [...state.recent, altitude].slice(-5)
  const a = median(recent) as number
  if (state.stable === null) return { recent, stable: a, gain: 0, loss: 0 }
  const delta = a - state.stable
  if (Math.abs(delta) < ELEVATION_NOISE_FLOOR_M) return { ...state, recent }
  return {
    recent,
    stable: a,
    gain: state.gain + (delta > 0 ? delta : 0),
    loss: state.loss + (delta < 0 ? -delta : 0),
  }
}

export function summarizeElevation(altitudes: Array<number | null>): { gainM: number; lossM: number } {
  let s = INITIAL_ELEVATION
  for (const a of altitudes) s = stepElevation(s, a)
  return { gainM: Math.round(s.gain), lossM: Math.round(s.loss) }
}
