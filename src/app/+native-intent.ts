// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { redirectRunrPath } from '../lib/links'

/**
 * Incoming runr links:
 *   runr://start?e=<base64url JSON>  ->  /plan?e=...    (Repr's "Start in runr")
 *   runr://finish-run                ->  /run?finish=1  (the lock-screen card's Finish, paused only)
 * The mapping lives in src/lib/links.ts (pure).
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return redirectRunrPath(path)
}
