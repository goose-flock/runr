// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Engine types. Everything in src/engine is pure TypeScript: no I/O, no clock reads, no React.
 * Time is always supplied by the caller (epoch milliseconds), so a recorded trace replays identically.
 * Units are SI: metres, seconds (milliseconds for timestamps), metres per second.
 */

/** One location sample as delivered by the OS (expo-location, a GPX file, a FIT record). */
export interface Sample {
  /** Epoch ms when the fix was acquired. */
  timestamp: number
  lat: number
  lon: number
  /** Horizontal accuracy in metres; null when the source has none (file imports). */
  accuracy: number | null
  /** Metres above sea level. */
  altitude: number | null
  /** Doppler speed in m/s; null when the device cannot tell. */
  speed: number | null
  /** Beats per minute, from a BLE strap or a file. */
  heartRate?: number | null
  /** Steps per minute. */
  cadence?: number | null
}

/** A kept, decimated (about 1 per second) accepted fix with the run totals at that moment. */
export interface TrackPoint {
  timestamp: number
  lat: number
  lon: number
  accuracy: number | null
  altitude: number | null
  /** Cumulative filtered distance in metres at this point. */
  distanceM: number
  /** Pause-corrected elapsed time at this point, ms. */
  movingMs: number
  /** Segment index; increments after every pause so exports and analysis never join across a stop. */
  seg: number
  heartRate: number | null
  cadence: number | null
}

export interface Split {
  /** 1-based; the final partial split has the next index and partial = true. */
  index: number
  distanceM: number
  durationMs: number
  paceSecPerKm: number | null
  /** Moving time at the end of this split. */
  endMovingMs: number
  /** Cumulative distance at the end of this split. */
  endDistanceM: number
  partial: boolean
}

export interface Lap {
  index: number
  /** Moving time of the whole run when the lap button was hit. */
  movingMs: number
  distanceM: number
  /** Length of this lap. */
  lapDistanceM: number
  lapDurationMs: number
  lapPaceSecPerKm: number | null
}

/** A stretch with no usable fixes while the runner was still moving (tunnel, bad sky). */
export interface Gap {
  startedAt: number
  endedAt: number
  /** Straight-line distance credited across the gap. */
  bridgedM: number
}

export const REJECT_REASONS = ['low-accuracy', 'impossible-speed', 'duplicate', 'stale'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]
export type RejectReasonCounts = Record<RejectReason, number>

export const emptyRejectCounts = (): RejectReasonCounts => ({
  'low-accuracy': 0,
  'impossible-speed': 0,
  duplicate: 0,
  stale: 0,
})
