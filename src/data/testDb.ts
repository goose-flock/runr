// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** In-memory runr database for tests (node:sqlite plus runr's migrations). Never imported by app code. */
import { openMigrated, type Db } from '@goose/data-core'
import { openNodeMemoryDb } from '@goose/data-core/node'
import { MIGRATIONS } from './schema'

export function openMemoryDb(): Promise<Db> {
  return openMigrated(openNodeMemoryDb, MIGRATIONS)
}
