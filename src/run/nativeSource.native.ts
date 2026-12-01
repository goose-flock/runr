// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import * as Location from 'expo-location'
import { LocationAccuracy } from 'expo-location'
import { RUN_TASK } from './constants'
import type { LocationSource, SourceStartOptions } from './source'

async function startUpdates(o: SourceStartOptions): Promise<void> {
  await Location.startLocationUpdatesAsync(RUN_TASK, {
    accuracy: LocationAccuracy.BestForNavigation,
    timeInterval: 1000,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: o.title,
      notificationBody: o.body,
      notificationColor: o.color,
      killServiceOnDestroy: false,
    },
  })
}

/** expo-location's foreground service delivering to RUN_TASK. "While using the app" is enough; never background location. */
export const nativeSource: LocationSource = {
  start: startUpdates,
  async restart(o) {
    if (await Location.hasStartedLocationUpdatesAsync(RUN_TASK)) await Location.stopLocationUpdatesAsync(RUN_TASK)
    await startUpdates(o)
  },
  async stop() {
    if (await Location.hasStartedLocationUpdatesAsync(RUN_TASK)) await Location.stopLocationUpdatesAsync(RUN_TASK)
  },
  isRunning: () => Location.hasStartedLocationUpdatesAsync(RUN_TASK),
}
