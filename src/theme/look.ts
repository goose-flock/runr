// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The Look setting (Flock decision 6C): true black is the default in every Flock app. Black, Paper (the off-white tokens) or Like phone
 * (follows the phone's light/dark). Stored on this phone in local_kv under `flock.look`. The screens read the colour scheme, so the Look is
 * applied by pinning the app's colour scheme (Appearance.setColorScheme); "phone" releases the pin.
 */
import { Appearance } from 'react-native'

export type Look = 'black' | 'paper' | 'phone'
export const LOOK_KEY = 'flock.look'
export const DEFAULT_LOOK: Look = 'black'

export const LOOK_OPTIONS = [
  { value: 'black', label: 'Black' },
  { value: 'paper', label: 'Paper' },
  { value: 'phone', label: 'Like phone' },
] as const

/** Anything stored that is not one of the three (never chosen, an old or damaged value) is Black. */
export function parseLook(v: unknown): Look {
  return v === 'black' || v === 'paper' || v === 'phone' ? v : DEFAULT_LOOK
}

/** The colour scheme a Look pins; null lets the phone decide. */
export function schemeForLook(look: Look): 'dark' | 'light' | null {
  return look === 'black' ? 'dark' : look === 'paper' ? 'light' : null
}

export function applyLook(look: Look): void {
  Appearance.setColorScheme(schemeForLook(look) ?? 'unspecified')
}
