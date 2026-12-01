// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Opens the on-device database once per process and builds the repositories. Shared by the screens (src/app/_db.ts) and by the run store, which
 * must reach the database from a headless start (the OS starts the app only for the location task, with no screen mounted).
 */
import { openDb, type Db } from './db'
import { createRepos, type Repos } from './repo'

export interface AppData {
  db: Db
  repos: Repos
}

let booting: Promise<AppData> | null = null

/** Open and migrate. Runs once per process; every caller shares the same promise. Local only, never the network. */
export function bootstrapData(): Promise<AppData> {
  booting ??= (async () => {
    const db = await openDb()
    return { db, repos: createRepos(db) }
  })()
  // A failed boot may be retried by the next call.
  booting.catch(() => {
    booting = null
  })
  return booting
}
