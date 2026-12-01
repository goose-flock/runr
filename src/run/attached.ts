// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What `controller.attach()` found when the app came up, kept for home: `live` sends home straight to Running, `interrupted` shows the
 * Resume screen. The root layout sets it; home clears it once the runner has chosen.
 */
import { useSyncExternalStore } from 'react'
import type { AttachResult } from './controller'

let current: AttachResult | null = null
const listeners = new Set<() => void>()

export function setAttached(r: AttachResult | null): void {
  current = r
  for (const l of [...listeners]) l()
}

export function getAttached(): AttachResult | null {
  return current
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Null until the layout has attached. */
export function useAttached(): AttachResult | null {
  return useSyncExternalStore(subscribe, getAttached, getAttached)
}
