// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import * as IntentLauncher from 'expo-intent-launcher'

export { isSamsung } from './batteryCommon'

/** The battery optimisation list page, never the request dialog. */
export async function openBatterySettings(): Promise<void> {
  await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
}
