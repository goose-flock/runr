// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RouteGeometry } from './project'

/** Thumbnails decode lazily for the visible rows and keep their projected geometry for the session. Cleared after a Trim end. */
export const routeCache = new Map<string, { geo: RouteGeometry; hidden: boolean }>()

export function clearRouteCache(runId?: string): void {
  if (!runId) return routeCache.clear()
  for (const k of [...routeCache.keys()]) if (k.startsWith(`${runId}|`)) routeCache.delete(k)
}
