// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Home's own foreground position watch: only while home is visible, no service, no task, nothing recorded. Web: the browser's
 * geolocation when there is one. The Android build resolves gpsWatch.native.ts. Returns a stop function.
 */
import type { LocationLike } from './samples'

export async function watchFixes(onFix: (l: LocationLike) => void): Promise<() => void> {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined
  if (!geo) return () => {}
  const id = geo.watchPosition(
    (p) => onFix({ timestamp: p.timestamp, coords: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, speed: p.coords.speed } }),
    () => {},
    { enableHighAccuracy: true, maximumAge: 1000 },
  )
  return () => geo.clearWatch(id)
}
