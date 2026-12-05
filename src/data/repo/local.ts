// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Db } from '../db'
import { fromJson, toJson } from './base'

/**
 * This phone's own state, not synced and never in a backup: the plan waiting from Repr, the time-only run clock,
 * UI choices, dev switches. Keys are namespaced `plan.*`, `run.*`, `ui.*`, `dev.*`; values are JSON.
 *
 * Keys: `plan.pending`, `run.timed`, `ui.hero.intervals|distance|time|free`, `ui.lastTarget`, `ui.welcomeSeen`,
 * `flock.look` (black|paper|phone), `ui.batteryCardSeen`, `ui.batteryCardDue`, `dev.cpuWakeLock`.
 */
export function createLocalRepo(db: Db) {
  return {
    async get<T>(key: string, fallback: T): Promise<T> {
      const r = await db.get<{ value: string }>('SELECT value FROM local_kv WHERE id=?', [key])
      return r ? fromJson<T>(r.value, fallback) : fallback
    },
    async set(key: string, value: unknown): Promise<void> {
      await db.run('INSERT INTO local_kv (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value', [key, toJson(value)])
    },
    async remove(key: string): Promise<void> {
      await db.run('DELETE FROM local_kv WHERE id=?', [key])
    },
  }
}
export type LocalRepo = ReturnType<typeof createLocalRepo>
