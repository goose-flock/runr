// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from '../../data/__tests__/helpers'
import { buildRunCompletedEvent } from '../../flock/reprReport'
import { addTimedDistance } from './timedDistance'

describe('a time-only run on Finish', () => {
  const START = 1_800_000_000_000
  async function timedRun() {
    const { repos } = await setup()
    const run = await repos.runs.createManual({ source: 'timed', startedAt: START, distanceM: 0, movingMs: 31 * 60_000 + 2000, name: 'Morning run', feel: 'right' })
    return { repos, run }
  }

  it('without a distance: time only, no pace, nothing to report', async () => {
    const { repos, run } = await timedRun()
    expect(run).toMatchObject({ distanceM: 0, reportState: 'none', source: 'timed' })
    expect(run.avgPaceSecPerKm).toBeUndefined()
    expect(buildRunCompletedEvent({ ...run, summary: run.summary, splits: run.splits }, START + 1, { tzOffsetMin: 0 })).toBeNull()
    expect((await repos.runs.get(run.id))?.reportState).toBe('none')
  })

  it('with a distance: the run gets a pace and is pending for Repr, keeping name and feel', async () => {
    const { repos, run } = await timedRun()
    await addTimedDistance(repos, run, 5000, true)
    const after = (await repos.runs.get(run.id))!
    expect(after).toMatchObject({ source: 'timed', distanceM: 5000, name: 'Morning run', feel: 'right', reportState: 'pending' })
    expect(after.avgPaceSecPerKm).toBeCloseTo(372.4, 1)
    expect(buildRunCompletedEvent({ ...after, summary: after.summary, splits: after.splits }, START + 1, { tzOffsetMin: 0 })).not.toBeNull()
  })

  it('with reporting off the run stays out of Repr', async () => {
    const { repos, run } = await timedRun()
    await addTimedDistance(repos, run, 5000, false)
    expect((await repos.runs.get(run.id))?.reportState).toBe('none')
  })
})
