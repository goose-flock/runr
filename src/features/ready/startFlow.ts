// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The asks of the first Start: location "while using the app", then notifications on Android 13+, once. Never background location.
 * Dependencies are passed in, so the order and the stop conditions are unit-tested without a phone.
 */
import type { LocationAccess } from '../../run/permissions'

export interface StartDeps {
  locationAccess(): Promise<LocationAccess>
  requestLocation(): Promise<LocationAccess>
  notificationsAllowed(): Promise<boolean>
  requestNotifications(): Promise<boolean>
  local: { get<T>(key: string, fallback: T): Promise<T>; set(key: string, value: unknown): Promise<void> }
}

export type StartOutcome =
  /** `notificationsDenied`: the run records, but the card cannot show on the lock screen (a quiet line on home). */
  | { ok: true; notificationsDenied: boolean }
  /** Not allowed to record: home shows the matching location state. */
  | { ok: false; access: LocationAccess }

export async function ensureRunPermissions(d: StartDeps): Promise<StartOutcome> {
  let access = await d.locationAccess()
  if (access === 'undetermined' || access === 'denied') access = await d.requestLocation()
  // The web has no screen-off recording; Start goes on and Running says why (the Android build is where this matters).
  if (access !== 'granted' && access !== 'unsupported') return { ok: false, access }
  let notificationsDenied = false
  if (access === 'granted' && !(await d.notificationsAllowed())) {
    const asked = await d.local.get('ui.notifAsked', false)
    if (asked) notificationsDenied = true
    else {
      await d.local.set('ui.notifAsked', true)
      notificationsDenied = !(await d.requestNotifications())
    }
  }
  return { ok: true, notificationsDenied }
}
