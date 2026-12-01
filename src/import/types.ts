// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Sample } from '../engine/types'

export type ImportFormat = 'gpx' | 'tcx' | 'fit'

/** Header totals a watch wrote itself; they win over what the engine derives from the points. */
export interface DeclaredTotals {
  distanceM?: number
  /** Timer time (pauses excluded). */
  movingMs?: number
  elevationGainM?: number
  elevationLossM?: number
  /** Steps per minute. */
  cadence?: number
}

export interface ImportedActivity {
  format: ImportFormat
  name: string | null
  sport: string | null
  /** From the file header when it has one, else the first point. */
  startedAt: number
  /** May be empty for treadmill files that carry only totals. */
  samples: Sample[]
  declared: DeclaredTotals
  warnings: string[]
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportError'
  }
}
