// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import * as Location from 'expo-location'
import { LocationAccuracy } from 'expo-location'
import type { LocationLike } from './samples'

/**
 * A foreground watch for home's GPS line: needs the permission to be granted already (it never asks), stops when home is hidden.
 * It never raises Google's "Location Accuracy" dialog (`mayShowUserSettingsDialog: false`): home is a status line, not the run, and the dialog
 * came up on every visit to a phone with the setting off. When the watch cannot start the line stays "NO GPS YET" and Start still works.
 */
export async function watchFixes(onFix: (l: LocationLike) => void): Promise<() => void> {
  try {
    const perm = await Location.getForegroundPermissionsAsync()
    if (!perm.granted) return () => {}
    const sub = await Location.watchPositionAsync(
      { accuracy: LocationAccuracy.High, timeInterval: 1000, distanceInterval: 0, mayShowUserSettingsDialog: false },
      (l) => onFix(l),
    )
    return () => sub.remove()
  } catch {
    return () => {}
  }
}
