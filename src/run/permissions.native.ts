// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import * as IntentLauncher from 'expo-intent-launcher'
import * as Location from 'expo-location'
import * as Notifications from 'expo-notifications'
import { Linking } from 'react-native'
import type { LocationAccess } from './permissions'

export type { LocationAccess }

async function fromResponse(r: Location.LocationPermissionResponse): Promise<LocationAccess> {
  if (r.status === Location.PermissionStatus.UNDETERMINED) return 'undetermined'
  if (r.status !== Location.PermissionStatus.GRANTED) return r.canAskAgain ? 'denied' : 'blocked'
  return (await Location.hasServicesEnabledAsync()) ? 'granted' : 'services_off'
}

export async function locationAccess(): Promise<LocationAccess> {
  return fromResponse(await Location.getForegroundPermissionsAsync())
}

export async function requestLocation(): Promise<LocationAccess> {
  return fromResponse(await Location.requestForegroundPermissionsAsync())
}

export async function notificationsAllowed(): Promise<boolean> {
  return (await Notifications.getPermissionsAsync()).granted
}

export async function requestNotifications(): Promise<boolean> {
  return (await Notifications.requestPermissionsAsync()).granted
}

export function openAppSettings(): Promise<void> {
  return Linking.openSettings()
}

export async function openLocationSettings(): Promise<void> {
  try {
    await Location.enableNetworkProviderAsync()
  } catch {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.LOCATION_SOURCE_SETTINGS)
  }
}
