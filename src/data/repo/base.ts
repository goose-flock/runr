// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Repository helpers come from @goose/data-core (context, ids, JSON columns, upsert, soft delete, sync reads and
 * writes); only the list of synced tables is runr's own.
 */
import { applyRemote as applyRemoteIn, changedSince as changedSinceIn, type Ctx, type Row } from '@goose/data-core'

// Everything but changedSince and applyRemote, which take runr's own table list below.
export { bool, fromJson, makeCtx, newId, nn, normalizeName, placeholders, softDelete, toJson, upsert } from '@goose/data-core'
export type { Ctx, RepoOptions } from '@goose/data-core'

/** Tables the flock's blob sync moves, parents first: run.shoe_id references shoe, so shoe must apply before run.
 *   `recording` (the in-flight checkpoint) and `local_kv` (this phone's own state) are deliberately not among them. */
export const SYNC_TABLES = ['shoe', 'run', 'setting'] as const
export type SyncTable = (typeof SYNC_TABLES)[number]

/** Rows (including soft-deleted) changed after `since`, for the blob sync. Defaults to runr's SYNC_TABLES. */
export function changedSince(ctx: Ctx, since: number, tables: readonly SyncTable[] = SYNC_TABLES): Promise<Record<string, Row[]>> {
  return changedSinceIn(ctx, since, tables)
}

/** Apply rows pulled from sync: last-writer-wins on updated_at. */
export function applyRemote(ctx: Ctx, table: SyncTable, rows: Row[]): Promise<number> {
  return applyRemoteIn(ctx, table, rows)
}
