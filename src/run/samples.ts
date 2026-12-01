// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Sample } from '../engine/types'

/** The part of expo-location's `LocationObject` runr reads (structural, so this file imports no native module). */
export interface LocationLike {
  timestamp: number
  coords: {
    latitude: number
    longitude: number
    accuracy: number | null
    altitude: number | null
    speed: number | null
    heading?: number | null
  }
}

/** One OS fix as an engine `Sample` (heading dropped). A negative `speed` or `accuracy` from the OS means unknown -> null. */
export function toSample(l: LocationLike): Sample {
  const { latitude, longitude, accuracy, altitude, speed } = l.coords
  return {
    timestamp: l.timestamp,
    lat: latitude,
    lon: longitude,
    accuracy: accuracy !== null && accuracy >= 0 ? accuracy : null,
    altitude: altitude ?? null,
    speed: speed !== null && speed >= 0 ? speed : null,
  }
}

/** A batch in time order (the OS may deliver fixes out of order after a gap). Does not mutate its input. */
export function toSamples(batch: readonly LocationLike[]): Sample[] {
  return batch.map(toSample).sort((a, b) => a.timestamp - b.timestamp)
}
