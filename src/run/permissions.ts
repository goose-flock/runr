// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Linking } from 'react-native'

/** What the location permission and the phone's location switch say. */
export type LocationAccess =
  | 'undetermined' // never asked: the first Start asks
  | 'granted'
  | 'denied' // asked, the system can ask again
  | 'blocked' // "don't ask again": only the app settings can change it
  | 'services_off' // permission granted, the phone's location switch is off
  | 'unsupported' // web: no screen-off recording

/** Web and tests. The Android build resolves permissions.native.ts. */
export async function locationAccess(): Promise<LocationAccess> {
  return 'unsupported'
}
/** Ask for location "while using the app" (never background). */
export async function requestLocation(): Promise<LocationAccess> {
  return 'unsupported'
}
export async function notificationsAllowed(): Promise<boolean> {
  return false
}
/** Android 13+: asked after location, once. */
export async function requestNotifications(): Promise<boolean> {
  return false
}
/** "Allow location" after "don't ask again": opens runr's app settings. */
export function openAppSettings(): Promise<void> {
  return Linking.openSettings()
}
/** "Turn on location": the phone's location switch. No-op on web. */
export async function openLocationSettings(): Promise<void> {}
