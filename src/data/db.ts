// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Database access. The adapter interface, the migration runner and the drivers live in @goose/data-core;
 * this file binds them to runr's schema. Tests open an in-memory database through ./testDb (never bundled).
 */
import { migrate as migrateWith, openMigrated, type Db } from '@goose/data-core'
import { openExpoDb } from '@goose/data-core/expo'
import { MIGRATIONS } from './schema'

export type { Db, Row, SqlValue } from '@goose/data-core'

/** Open the on-device database (expo-sqlite) and migrate it. */
export function openDb(name = 'runr.db'): Promise<Db> {
  return openMigrated(() => openExpoDb(name), MIGRATIONS)
}

/** Apply pending migrations; returns the schema version afterwards. */
export function migrate(db: Db): Promise<number> {
  return migrateWith(db, MIGRATIONS)
}
