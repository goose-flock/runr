// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Db } from '../db'
import type { RepoOptions } from './base'
import { createLocalRepo } from './local'
import { createRecordingRepo } from './recording'
import { createRunRepo } from './run'
import { createSettingsRepo } from './settings'
import { createShoeRepo } from './shoe'

export function createRepos(db: Db, opts?: RepoOptions) {
  return {
    runs: createRunRepo(db, opts),
    shoes: createShoeRepo(db, opts),
    settings: createSettingsRepo(db, opts),
    recording: createRecordingRepo(db, opts),
    local: createLocalRepo(db),
  }
}
export type Repos = ReturnType<typeof createRepos>

export * from './base'
export * from './local'
export * from './recording'
export * from './run'
export * from './settings'
export * from './shoe'
