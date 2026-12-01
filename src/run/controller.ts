// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The run controller: what screens and the layout call. It starts and stops the service and the
 * card, and sends user actions to the single writer in src/run/store.ts with `at = Date.now()`.
 */
import { useSyncExternalStore } from 'react'
import type { RunPlan } from '@goose/flock-events'
import type { Repos } from '../data/repo'
import type { HeroKind } from '../features/running/hero'
import { runCore, runStore, type RunSnapshot } from './store'

export interface StartOptions {
  /** Repr's plan, an own target, the guard's alternative, or null for Just run. */
  plan: RunPlan | null
  /** Only a real `program_day` id (never a coach reference). */
  programDayId?: string
}

/** What `attach()` found when the app came up. */
export type AttachResult =
  | { kind: 'none' }
  /** The service is still delivering (the process was only rebuilt): home goes straight to Running. */
  | { kind: 'live' }
  /** The recording survived but nothing is delivering: home shows the Resume screen. */
  | { kind: 'interrupted'; timed: boolean; distanceM: number; movingMs: number; savedAt: number }

export interface RunController {
  /** Called once from the root layout after the database is ready. Never throws. */
  attach(deps: { repos: Repos }): Promise<AttachResult>
  start(opts: StartOptions): Promise<void>
  /** Time-only run: no location, no service. */
  startTimed(opts: StartOptions): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  lap(): Promise<void>
  /** Ends the current interval or run/walk segment now; it becomes a lap. */
  skipRep(): Promise<void>
  /** Mute voice, this run only (not the setting). */
  mute(on: boolean): void
  /** Save the run and stop the service: returns the new run id for Finish. */
  finish(): Promise<string | null>
  /** Throw the recording away (finishing while locking saves nothing). */
  discard(): Promise<void>
  /** Resume screen: restart the service on the loaded state; the engine's silence rule books the gap. */
  resumeInterrupted(): Promise<void>
  /** Resume screen: finish at `meta.savedAt`, then Finish. Returns the run id. */
  saveInterrupted(): Promise<string | null>
  /** Tap a small figure on Running: remember it as this run shape's hero. */
  promoteHero(hero: HeroKind): Promise<void>
  /** "Try again" after the service could not start. */
  retryStart(): Promise<void>
  /** "Restart location" after the service stopped delivering: the same recorder state, a fresh start of the updates. */
  restartLocation(): Promise<void>
}

export const controller: RunController = {
  attach: ({ repos }) => runCore.attach(repos),
  start: (opts) => runCore.start(opts),
  startTimed: (opts) => runCore.startTimed(opts),
  pause: () => runCore.pause(),
  resume: () => runCore.resume(),
  lap: () => runCore.lap(),
  skipRep: () => runCore.skipRep(),
  mute: (on) => runCore.mute(on),
  finish: () => runCore.finish(),
  discard: () => runCore.discard(),
  resumeInterrupted: () => runCore.resumeInterrupted(),
  saveInterrupted: () => runCore.saveInterrupted(),
  promoteHero: (hero) => runCore.promote(hero),
  retryStart: () => runCore.retryStart(),
  restartLocation: () => runCore.restartLocation(),
}

/** The live run, as one snapshot per change. */
export function useRun(): RunSnapshot {
  return useSyncExternalStore(runStore.subscribe, runStore.getSnapshot, runStore.getSnapshot)
}

// The ticking view: one shared store, so every screen that wants a moving clock reads the same snapshot, recomputed every CLOCK_MS and on every change.
const CLOCK_MS = 250
const clockListeners = new Set<() => void>()
let clockView: RunSnapshot = runStore.getSnapshot()
let clockTimer: ReturnType<typeof setInterval> | null = null
let clockUnsub: (() => void) | null = null

function refreshClock(): void {
  const snap = runStore.getSnapshot()
  clockView = snap.phase === 'idle' ? snap : runStore.view(Date.now())
  for (const l of [...clockListeners]) l()
}

function subscribeClock(listener: () => void): () => void {
  clockListeners.add(listener)
  if (clockListeners.size === 1) {
    refreshClock()
    clockTimer = setInterval(refreshClock, CLOCK_MS)
    clockUnsub = runStore.subscribe(refreshClock)
  }
  return () => {
    clockListeners.delete(listener)
    if (clockListeners.size === 0) {
      if (clockTimer) clearInterval(clockTimer)
      clockUnsub?.()
      clockTimer = null
      clockUnsub = null
    }
  }
}

/** The live run with its clock moving: the snapshot recomputed every 250 ms and on every change (a screen's ticking figures). */
export function useRunClock(): RunSnapshot {
  return useSyncExternalStore(subscribeClock, () => clockView, () => clockView)
}
