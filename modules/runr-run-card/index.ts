// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// A lock-screen chronometer card for a run.
import { requireOptionalNativeModule } from 'expo'

/** A tap on the card's actions, with the time of the tap (not the time it was read). */
export interface CardAction {
  type: 'pause' | 'resume' | 'lap'
  /** Epoch ms of the tap. */
  at: number
}

export interface RunCardShow {
  /** Epoch ms when the run started (the chronometer base while running). */
  startedAt: number
  /** Paused time so far, ms (the chronometer base is `startedAt + pausedMs`). */
  pausedMs: number
  /** "Easy run" (the system-template fallback's title). */
  title: string
  /** "EASY · 5 KM" or null for Just run. */
  planLine: string | null
  text: string
}

export interface RunCardUpdate {
  state: 'running' | 'paused' | 'auto'
  /** Epoch ms the chronometer counts from while running: `now - movingMs`. */
  movingBaseAt: number
  /** "4.38 km": the unit travels with the number (the card draws it as it is). */
  distance: string
  /** "6:42 /km" */
  pace: string
  text: string
}

/**
 * The native run card, Kotlin in this folder's android/ directory.
 * `Finish` (paused only) is a PendingIntent to `runr://finish-run`, not an action here.
 */
export interface RunCardNative {
  show(o: RunCardShow): void
  update(o: RunCardUpdate): void
  hide(): void
  /** Taps since the last drain, in tap order, with tap times. */
  drainActions(): CardAction[]
  /** PARTIAL_WAKE_LOCK; released by `hide()`. */
  setCpuAwake(on: boolean): void
  isIgnoringBatteryOptimizations(): boolean
  addListener(event: 'action', fn: (a: CardAction) => void): { remove(): void }
}

/** The native module, or null where there is none (web, tests, a build without it). Imported only by src/run/card.ts. */
export const nativeRunCard: RunCardNative | null = requireOptionalNativeModule<RunCardNative>('RunrRunCard')
