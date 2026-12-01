// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { flockLink } from '@goose/flock-link'
import type { FlockLinkSender } from './flockLinkTransport'

/** The one place Runr imports `@goose/flock-link` (the native-import guard allows it in *.native.ts files). Null in a build without the module. */
export const flockLinkNative: FlockLinkSender | null = flockLink
