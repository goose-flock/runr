// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RecorderState } from '../../engine/recorder'
import type { Db } from '../db'
import { type Ctx, type RepoOptions, fromJson, makeCtx, toJson, upsert } from './base'
import type { RunPlan } from './run'

/** Things chosen before the start that must survive a crash with the recording. */
export interface RecordingMeta {
  programDayId?: string
  plan?: RunPlan
  shoeId?: string
  /** Wall-clock time of the last save; a resumed run folds the gap into a pause. */
  savedAt?: number
  /** What the run pipeline keeps beside the recorder so a resume stays quiet and keeps its place (src/run/store.ts). */
  extra?: {
    /** Time skipped by Skip rep, ms. */
    skipMs: number
    muted: boolean
    /** What has already been said (src/run/cues.ts CueState; plain data). */
    cue: unknown
    /** Wall clock minus fix clock, ms, when the OS's fixes were stamped on a clock that disagrees with the phone's (> 30 s); 0 or absent otherwise. */
    clockOffsetMs?: number | null
  }
}

/** Checkpoint of the run in progress: a single row, rewritten every few seconds (not synced). */
export function createRecordingRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)
  return {
    async save(state: RecorderState, meta: RecordingMeta = {}): Promise<void> {
      await upsert(ctx, 'recording', { id: 'current', state: toJson(state), meta: toJson({ ...meta, savedAt: ctx.now() }) })
    },
    async load(): Promise<{ state: RecorderState; meta: RecordingMeta } | null> {
      const r = await db.get<{ state: string; meta: string }>("SELECT state, meta FROM recording WHERE id='current' AND deleted=0")
      if (!r) return null
      const state = fromJson<RecorderState | null>(r.state, null)
      return state && state.v === 1 ? { state, meta: fromJson<RecordingMeta>(r.meta, {}) } : null
    },
    async clear(): Promise<void> {
      await db.run("DELETE FROM recording WHERE id='current'")
    },
  }
}
export type RecordingRepo = ReturnType<typeof createRecordingRepo>
