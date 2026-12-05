// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The Look setting (Flock decision 6C): true black is the default in every Flock app. Black, Paper (the off-white tokens) or Like phone
 * (follows the phone's light/dark). Stored on this phone in local_kv under `flock.look`. The screens read the colour scheme, so the Look is
 * applied by pinning the app colour scheme (applyLook.ts); "phone" releases the pin.
 */
import { DEFAULT_LOOK, LOOK_KEY, parseLook, resolveLook, type Look } from '@goose/tokens'

// The type, the storage key and the parser are the kit's, shared by every Flock app.
export { DEFAULT_LOOK, LOOK_KEY, parseLook }
export type { Look }

export const LOOK_OPTIONS = [
  { value: 'black', label: 'Black' },
  { value: 'paper', label: 'Paper' },
  { value: 'phone', label: 'Like phone' },
] as const

/** The colour scheme a Look pins; null lets the phone decide. */
export function schemeForLook(look: Look): 'dark' | 'light' | null {
  return look === 'phone' ? null : resolveLook(look, null)
}
