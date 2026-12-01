// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { FLOCK_PACKAGES, validateRunCompleted, type RunCompletedEvent } from '@goose/flock-events'
import { finishedFixture, setup } from '../data/__tests__/helpers'
import { createFlockLinkTransport, NIBBL_PACKAGE, type FlockLinkSender } from './flockLinkTransport'
import { NIBBL_MAX_AGE_MS, reportPending, reportPendingNibbl, type ReprTransport, type TransportResult } from './outboxCore'

const recorder = (result: TransportResult) => {
  const sent: RunCompletedEvent[] = []
  const t: ReprTransport = {
    async send(e) {
      sent.push(e)
      return result
    },
  }
  return { t, sent }
}

/** One recorded run, pending for both targets, plus the clock a fresh pass should use (an hour after it started). */
async function withRun(o: { reportState?: 'pending' | 'none'; nibblState?: 'pending' | 'none' } = {}) {
  const s = await setup()
  const finished = finishedFixture('steady-5k')
  const { run } = await s.repos.runs.create({ finished, externalId: 'x0', source: 'gpx', reportState: o.reportState ?? 'pending', nibblState: o.nibblState ?? 'pending' })
  return { ...s, id: run.id, startedAt: run.startedAt, fresh: run.startedAt + 3_600_000 }
}

describe('report to Nibbl', () => {
  it('a new recorded run can be pending for both targets, and a plain create leaves Nibbl none', async () => {
    const { repos, id } = await withRun()
    const run = await repos.runs.get(id)
    expect([run?.reportState, run?.nibblState]).toEqual(['pending', 'pending'])
    expect((await repos.runs.pendingNibbl()).map((r) => r.id)).toEqual([id])
    const plain = await repos.runs.create({ finished: finishedFixture('steady-5k'), externalId: 'x1', source: 'gpx' })
    expect(plain.run.nibblState).toBe('none')
  })

  it('both targets are independent: Repr delivered while Nibbl is not installed', async () => {
    const { repos, id, fresh } = await withRun()
    const repr = recorder('delivered')
    const nibbl = recorder('not_installed')
    expect(await reportPending(repos, repr.t, fresh)).toEqual({ sent: 1, stillPending: 0 })
    expect(await reportPendingNibbl(repos, nibbl.t, fresh)).toEqual({ sent: 0, stillPending: 1 })
    const run = await repos.runs.get(id)
    expect([run?.reportState, run?.nibblState]).toEqual(['sent', 'pending'])
    // Nibbl comes back later: only Nibbl sends, Repr is not asked again.
    const later = recorder('delivered')
    expect(await reportPendingNibbl(repos, later.t, fresh)).toEqual({ sent: 1, stillPending: 0 })
    expect((await repos.runs.get(id))?.nibblState).toBe('sent')
    expect(await repos.runs.pendingReports()).toEqual([])
  })

  it('Repr not installed does not hold Nibbl', async () => {
    const { repos, id, fresh } = await withRun()
    expect((await reportPending(repos, recorder('not_installed').t, fresh)).stillPending).toBe(1)
    expect((await reportPendingNibbl(repos, recorder('delivered').t, fresh)).sent).toBe(1)
    const run = await repos.runs.get(id)
    expect([run?.reportState, run?.nibblState]).toEqual(['pending', 'sent'])
  })

  it('with "Send runs to Nibbl" off, pending Nibbl runs are not sent', async () => {
    const { repos, id, fresh } = await withRun()
    await repos.settings.set('reportToNibbl', false)
    const { t, sent } = recorder('delivered')
    expect(await reportPendingNibbl(repos, t, fresh)).toEqual({ sent: 0, stillPending: 1 })
    expect(sent).toHaveLength(0)
    expect((await repos.runs.get(id))?.nibblState).toBe('pending')
    // Repr's setting is separate.
    expect((await reportPending(repos, recorder('delivered').t, fresh)).sent).toBe(1)
  })

  it('a pending Nibbl run older than 3 days becomes none without being sent', async () => {
    const { repos, id, startedAt } = await withRun()
    const { t, sent } = recorder('delivered')
    expect(await reportPendingNibbl(repos, t, startedAt + NIBBL_MAX_AGE_MS + 1)).toEqual({ sent: 0, stillPending: 0 })
    expect(sent).toHaveLength(0)
    expect((await repos.runs.get(id))?.nibblState).toBe('none')
    // Repr has no such rule.
    expect((await repos.runs.get(id))?.reportState).toBe('pending')
    expect((await reportPending(repos, recorder('delivered').t, startedAt + NIBBL_MAX_AGE_MS + 1)).sent).toBe(1)
  })

  it('a run just inside 3 days is still sent', async () => {
    const { repos, startedAt } = await withRun()
    const { t, sent } = recorder('delivered')
    expect((await reportPendingNibbl(repos, t, startedAt + NIBBL_MAX_AGE_MS)).sent).toBe(1)
    expect(sent).toHaveLength(1)
  })

  it('the event sent to Nibbl validates, and goes to Nibbl over flock-link', async () => {
    const { repos, id, fresh } = await withRun()
    const calls: Array<[string, string]> = []
    const native: FlockLinkSender = {
      send: async (pkg, json) => {
        calls.push([pkg, json])
        return 'delivered'
      },
    }
    const transport = createFlockLinkTransport(native, NIBBL_PACKAGE)
    expect(transport).not.toBeNull()
    await reportPendingNibbl(repos, transport!, fresh)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe(FLOCK_PACKAGES.nibbl)
    const event = JSON.parse(calls[0][1]) as RunCompletedEvent
    expect(validateRunCompleted(event).ok).toBe(true)
    expect(event.run.id).toBe(id)
    // The same event Repr gets.
    const repr = recorder('delivered')
    await reportPending(repos, repr.t, fresh)
    expect(repr.sent[0]).toEqual(event)
  })

  it('a null event (no distance) marks the Nibbl run none and sends nothing', async () => {
    const s = await setup()
    const run = await s.repos.runs.createManual({ source: 'timed', startedAt: 1_700_000_000_000, distanceM: 0, movingMs: 600_000, nibblState: 'pending' })
    const { t, sent } = recorder('delivered')
    await reportPendingNibbl(s.repos, t, 1_700_000_100_000)
    expect(sent).toHaveLength(0)
    expect((await s.repos.runs.get(run.id))?.nibblState).toBe('none')
  })
})
