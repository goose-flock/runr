// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Where an incoming runr link goes. Pure.
 *   runr://start?e=<base64url JSON>  ->  /plan?e=...   (Repr's "Start in runr": a plan with its reason and week)
 *   runr://finish-run                ->  /run?finish=1 (the card's Finish, paused only)
 * Anything else is left to the router. Accepts the full URL or the path the router already stripped.
 */
export function mapRunrLink(path: string): string | null {
  const m = /^(?:runr:\/\/)?\/*([^?#/]*)\/?(\?[^#]*)?/.exec(path)
  if (!m) return null
  const [, route, query = ''] = m
  if (route === 'start') return `/plan${query}`
  if (route === 'finish-run') return '/run?finish=1'
  return null
}

export function redirectRunrPath(path: string): string {
  try {
    return mapRunrLink(path) ?? path
  } catch {
    return path
  }
}
