// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Appearance } from 'react-native'
import { schemeForLook, type Look } from './look'

/** Pins the app's colour scheme to the Look (Appearance.setColorScheme); 'phone' releases the pin. Kept apart from look.ts so that file tests without React Native. */
export function applyLook(look: Look): void {
  Appearance.setColorScheme(schemeForLook(look) ?? 'unspecified')
}
