// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * runr's own backup: `changedSince(0)` rows of `run`, `shoe` and `setting` as JSON, in the sync row shape; restore is
 * `applyRemote` per table, last writer wins. No new format.
 */
import type { Db, Row } from '../../data/db'
import { applyRemote, changedSince, makeCtx, SYNC_TABLES, type SyncTable } from '../../data/repo/base'

export const BACKUP_TYPE = 'run-data-backup'
export const BACKUP_VERSION = 2

export interface Backup {
  app: 'runr'
  type: typeof BACKUP_TYPE
  version: typeof BACKUP_VERSION
  createdAt: number
  tables: Record<SyncTable, Row[]>
}

export async function buildBackup(db: Db, now: number): Promise<Backup> {
  const rows = await changedSince(makeCtx(db), 0)
  const tables = {} as Record<SyncTable, Row[]>
  for (const t of SYNC_TABLES) tables[t] = rows[t] ?? []
  return { app: 'runr', type: BACKUP_TYPE, version: BACKUP_VERSION, createdAt: now, tables }
}

export function backupFileName(now: number, tzOffsetMin: number): string {
  const d = new Date(now + tzOffsetMin * 60_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `runr-backup-${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}.json`
}

export type RestoreResult = { ok: true; runs: number; shoes: number; settings: number } | { ok: false; error: string }

/** Parse a backup file's text and apply it; everything or nothing (one transaction). */
export async function restoreBackup(db: Db, text: string): Promise<RestoreResult> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: "That file isn't a Runr backup." }
  }
  const b = data as Partial<Backup> | null
  if (!b || typeof b !== 'object' || b.app !== 'runr' || b.type !== BACKUP_TYPE) return { ok: false, error: "That file isn't a Runr backup." }
  if (b.version !== BACKUP_VERSION) return { ok: false, error: 'This backup was made by another version of Runr.' }
  const tables = b.tables
  if (!tables || typeof tables !== 'object') return { ok: false, error: "That backup has no data in it." }
  for (const t of SYNC_TABLES) {
    const rows = (tables as Record<string, unknown>)[t]
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== 'object' || typeof (r as Row).id !== 'string' || typeof (r as Row).updated_at !== 'number')) {
      return { ok: false, error: "That backup is damaged." }
    }
  }
  const ctx = makeCtx(db)
  const counts: Record<SyncTable, number> = { shoe: 0, run: 0, setting: 0 }
  try {
    await db.transaction(async () => {
      // Parents first: run.shoe_id references shoe.
      for (const t of SYNC_TABLES) counts[t] = await applyRemote(ctx, t, tables[t] as Row[])
    })
  } catch {
    return { ok: false, error: "That backup couldn't be restored. Nothing was changed." }
  }
  return { ok: true, runs: counts.run, shoes: counts.shoe, settings: counts.setting }
}

export function restoreSummary(r: Extract<RestoreResult, { ok: true }>): string {
  const runs = `${r.runs} ${r.runs === 1 ? 'run' : 'runs'}`
  const shoes = `${r.shoes} ${r.shoes === 1 ? 'pair of shoes' : 'pairs of shoes'}`
  return r.runs === 0 && r.shoes === 0 ? 'Everything in this backup was already here.' : `Restored ${runs} and ${shoes}.`
}
