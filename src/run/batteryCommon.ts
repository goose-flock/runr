// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Platform } from 'react-native'

/** Samsung needs the battery row: One UI puts apps to sleep in the middle of a run. Undefined on web. */
export function isSamsung(): boolean {
  const c = Platform.constants as { Manufacturer?: string } | undefined
  return Platform.OS === 'android' && (c?.Manufacturer ?? '').toLowerCase() === 'samsung'
}
