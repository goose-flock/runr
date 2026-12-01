// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** "Run discarded · Undo": Finish removes the run and goes home; home shows the kit's 5 s Undo bar for it. */
import { useSyncExternalStore } from 'react'

export interface DiscardedRun {
  id: string
  /** What the run's report state was, put back on Undo (Discard sets it to `none`). */
  reportState: 'none' | 'pending' | 'sent'
  /** Same, for the report to Nibbl. */
  nibblState: 'none' | 'pending' | 'sent'
  /** Changes with every discard so the 5 s start over. */
  token: number
}

let current: DiscardedRun | null = null
let counter = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of [...listeners]) l()
}

export function setDiscarded(id: string | null, reportState: DiscardedRun['reportState'] = 'pending', nibblState: DiscardedRun['nibblState'] = 'pending'): void {
  current = id ? { id, reportState, nibblState, token: ++counter } : null
  emit()
}

export function useDiscarded(): DiscardedRun | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => current,
    () => current,
  )
}
