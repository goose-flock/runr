// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The checkpoint throttle: the recording is saved at most every 5 s while fixes arrive, and at once on every
 * pause, resume, lap, skip and finish. Pure: the caller passes the clock.
 */
export const CHECKPOINT_EVERY_MS = 5_000

export type CheckpointReason = 'batch' | 'pause' | 'resume' | 'lap' | 'skip' | 'finish'

export interface CheckpointState {
  /** Epoch ms of the last save, or null before the first. */
  lastSavedAt: number | null
}

export const INITIAL_CHECKPOINT: CheckpointState = { lastSavedAt: null }

export function checkpointDue(state: CheckpointState, reason: CheckpointReason, now: number): boolean {
  if (reason !== 'batch') return true
  return state.lastSavedAt === null || now - state.lastSavedAt >= CHECKPOINT_EVERY_MS
}

/** Call after a save. */
export function checkpointSaved(_state: CheckpointState, now: number): CheckpointState {
  return { lastSavedAt: now }
}
