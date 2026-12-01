// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { LocationSource } from './source'

/** Web and tests: there is no screen-off recording here. The Android build uses nativeSource.native.ts. */
export const nativeSource: LocationSource = {
  async start() {
    throw new Error('On Android, Runr records with the screen off.')
  },
  async restart() {
    throw new Error('On Android, Runr records with the screen off.')
  },
  async stop() {},
  async isRunning() {
    return false
  },
}
