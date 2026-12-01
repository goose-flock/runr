// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

export { isSamsung } from './batteryCommon'

/** Web: no battery settings. The Android build resolves battery.native.ts. */
export async function openBatterySettings(): Promise<void> {}
