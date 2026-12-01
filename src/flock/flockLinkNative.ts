// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { FlockLinkSender } from './flockLinkTransport'

/** Web and tests: no native module, so there is no flock-link transport. (Android: flockLinkNative.native.ts.) */
export const flockLinkNative: FlockLinkSender | null = null
