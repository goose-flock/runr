// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Repos } from '../../data/repo'
import type { FinishedRun } from '../../engine/summary'
import { clearRouteCache } from '../route/cache'
import { trimFinished } from './trim'

/** Decode the run's track, trim it at `endAt`, write it back with `runs.replaceFinished` (name, feel, shoe, notes, plan and report state stay). */
export async function trimRun(repos: Repos, runId: string, endAt: number, opts: { weightKg?: number | null; splitDistanceM?: number } = {}): Promise<FinishedRun> {
  const track = await repos.runs.track(runId)
  const finished = trimFinished(track, endAt, opts)
  await repos.runs.replaceFinished(runId, finished)
  clearRouteCache(runId)
  return finished
}
