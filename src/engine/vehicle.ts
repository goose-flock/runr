// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** "Are you in a vehicle?" detector, ported from the earlier Runr app: 25 km/h held for 30 s. */
export const VEHICLE_SPEED_MPS = 25 / 3.6
export const VEHICLE_WINDOW_MS = 30_000

export interface VehicleState {
  fastSince: number | null
}

export const INITIAL_VEHICLE: VehicleState = { fastSince: null }

export function advanceVehicle(state: VehicleState, speedMps: number | null | undefined, at: number): { state: VehicleState; prompt: boolean } {
  if (speedMps == null || !(speedMps >= VEHICLE_SPEED_MPS)) return { state: INITIAL_VEHICLE, prompt: false }
  const fastSince = state.fastSince ?? at
  return { state: { fastSince }, prompt: at - fastSince >= VEHICLE_WINDOW_MS }
}
