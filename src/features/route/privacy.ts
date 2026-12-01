// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { TrackPoint } from '../../engine/types'

/** The zone in metres. The setting is `privacyZoneM` (200 or 0 = off). */
export const PRIVACY_ZONE_M = 200

/** A drawn line needs at least this much run once the zone is on. */
export const MIN_DRAWN_M = 1000

/** Privacy zone: drop the points within the first and last `cutM` metres of cumulative
 *  distance. A run shorter than twice the cut comes back empty. `cutM` 0 returns the track unchanged. Pure.
 *  GPX export never calls this: that file is the runner's own. */
export function cutEnds(track: TrackPoint[], cutM: number): TrackPoint[] {
  if (cutM <= 0 || track.length === 0) return track
  const total = track[track.length - 1].distanceM
  if (total < 2 * cutM) return []
  return track.filter((p) => p.distanceM >= cutM && p.distanceM <= total - cutM)
}

/** Whether the zone hides the whole line of a run of this length ("Line hidden: shorter than 1 km"). */
export function lineHidden(totalM: number, cutM: number): boolean {
  return cutM > 0 && totalM < MIN_DRAWN_M
}
