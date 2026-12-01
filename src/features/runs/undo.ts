// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useSyncExternalStore } from 'react'

/**
 * The 5 s "Undo" of a deleted run, offered on the screen the delete goes back to.
 * One offer at a time; the Runs screen shows it and calls `runs.restore`.
 */
export interface UndoOffer {
  label: string
  runId: string
  token: number
}

let current: UndoOffer | null = null
let seq = 0
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

export function offerUndo(label: string, runId: string): void {
  current = { label, runId, token: ++seq }
  notify()
}

export function clearUndo(token?: number): void {
  if (token !== undefined && current?.token !== token) return
  current = null
  notify()
}

export function useUndoOffer(): UndoOffer | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => current,
    () => current,
  )
}
