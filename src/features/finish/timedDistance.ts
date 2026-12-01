// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { manualFinished, type Repos } from '../../data/repo'

/**
 * "Add distance" on a time-only run's Finish: the run was saved with distance 0 when the clock stopped; the runner may type a
 * distance. The summary is rewritten as a hand-entered run of the same start and moving time, so pace appears; the feel, name and shoe stay.
 * With a distance the run becomes reportable (`pending` for Repr and for Nibbl when their settings are on); without one it stays `none` (the report builder returns null for it).
 */
export async function addTimedDistance(repos: Pick<Repos, 'runs'>, run: { id: string; startedAt: number; movingMs: number }, distanceM: number, reporting: boolean, reportingNibbl = false): Promise<void> {
  await repos.runs.replaceFinished(run.id, manualFinished({ startedAt: run.startedAt, distanceM, movingMs: run.movingMs }))
  await repos.runs.setReportState(run.id, reporting ? 'pending' : 'none')
  await repos.runs.setNibblState(run.id, reportingNibbl ? 'pending' : 'none')
}
