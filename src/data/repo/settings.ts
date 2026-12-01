// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Db } from '../db'
import { type Ctx, type RepoOptions, fromJson, makeCtx, toJson, upsert } from './base'

export interface Settings {
  units: 'km' | 'mi'
  autoPause: boolean
  /** What runr says while running: every split, every 5 minutes of moving time, only alerts, or nothing. */
  cueMode: 'km' | 'time5' | 'alerts' | 'off'
  /** Speak pace alerts (needs a planned pace range or a target pace range). */
  cuePaceAlerts: boolean
  /** Keep the screen on while running (default off: the run records with the screen off). */
  keepScreenOn: boolean
  /** Privacy zone: metres cut from the start and end of every drawn line (200 or off). */
  privacyZoneM: 0 | 200
  /** Body weight for the calorie estimate; null = use the 70 kg default and say so. */
  weightKg: number | null
  maxHeartRate: number | null
  /** Send finished runs to Repr when it is installed. */
  reportToRepr: boolean
  /** Send finished runs to Nibbl when it is installed. */
  reportToNibbl: boolean
  /** Target pace alert tolerance, fraction of target. */
  paceAlertTolerance: number
}

export const DEFAULT_SETTINGS: Settings = {
  units: 'km',
  autoPause: true,
  cueMode: 'km',
  cuePaceAlerts: true,
  keepScreenOn: false,
  privacyZoneM: 200,
  weightKg: null,
  maxHeartRate: null,
  reportToRepr: true,
  reportToNibbl: true,
  paceAlertTolerance: 0.1,
}

export function createSettingsRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)
  return {
    async get<K extends keyof Settings>(key: K): Promise<Settings[K]> {
      const r = await db.get<{ value: string }>('SELECT value FROM setting WHERE id=? AND deleted=0', [key])
      return r ? fromJson<Settings[K]>(r.value, DEFAULT_SETTINGS[key]) : DEFAULT_SETTINGS[key]
    },
    async set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
      if (!(key in DEFAULT_SETTINGS)) throw new Error(`Unknown setting ${String(key)}`)
      await upsert(ctx, 'setting', { id: key, value: toJson(value) })
    },
    async all(): Promise<Settings> {
      const rows = await db.all<{ id: string; value: string }>('SELECT id, value FROM setting WHERE deleted=0')
      const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
      for (const r of rows) if (r.id in DEFAULT_SETTINGS) out[r.id] = fromJson(r.value, out[r.id])
      return out as unknown as Settings
    },
  }
}
export type SettingsRepo = ReturnType<typeof createSettingsRepo>
