// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunCompletedEvent } from '@goose/flock-events'
import { finishedFixture, setup } from '../data/__tests__/helpers'
import { MAX_EVENT_BYTES } from '@goose/flock-events'
import { createFlockLinkTransport, eventJson, REPR_PACKAGE, withFallback, type FlockLinkSender } from './flockLinkTransport'
import { nullTransport, reportPending, sendRunNow, type ReprTransport, type TransportResult } from './outboxCore'

const recorder = (result: TransportResult | (() => Promise<TransportResult>)) => {
  const sent: RunCompletedEvent[] = []
  const t: ReprTransport = {
    async send(e) {
      sent.push(e)
      return typeof result === 'function' ? result() : result
    },
  }
  return { t, sent }
}

async function withRuns(n: number, o: { reportState?: 'pending' | 'none' } = {}) {
  const s = await setup()
  const ids: string[] = []
  const finished = finishedFixture('steady-5k')
  for (let i = 0; i < n; i++) {
    const shifted = { ...finished, summary: { ...finished.summary, startedAt: finished.summary.startedAt + i * 86_400_000 } }
    const { run } = await s.repos.runs.create({ finished: shifted, externalId: `x${i}`, source: 'gpx', reportState: o.reportState ?? 'pending' })
    ids.push(run.id)
  }
  return { ...s, ids }
}

describe('reportPending', () => {
  it('pending -> delivered -> sent, with the run id as the event id suffix', async () => {
    const { repos, ids } = await withRuns(2)
    const { t, sent } = recorder('delivered')
    const out = await reportPending(repos, t, 1_800_000_000_000)
    expect(out).toEqual({ sent: 2, stillPending: 0 })
    expect(sent).toHaveLength(2)
    expect(sent[0].source).toBe('runr')
    expect(sent[0].run.id).toBe(ids[0])
    expect((await repos.runs.get(ids[0]))?.reportState).toBe('sent')
    expect((await repos.runs.get(ids[0]))?.reportedAt).toBeTypeOf('number')
    expect(await repos.runs.pendingReports()).toEqual([])
  })

  it('not_installed, rejected and error leave the run pending, and the pass stops at the first', async () => {
    for (const r of ['not_installed', 'rejected', 'error'] as const) {
      const { repos } = await withRuns(3)
      const { t, sent } = recorder(r)
      const out = await reportPending(repos, t, 1_800_000_000_000)
      expect(out).toEqual({ sent: 0, stillPending: 3 })
      expect(sent).toHaveLength(1)
      expect(await repos.runs.pendingReports()).toHaveLength(3)
    }
  })

  it('a throwing transport counts as an error and the run stays pending', async () => {
    const { repos } = await withRuns(1)
    const t: ReprTransport = {
      send: async () => {
        throw new Error('boom')
      },
    }
    expect((await reportPending(repos, t, 1_800_000_000_000)).stillPending).toBe(1)
  })

  it('the null transport (flock-link absent) keeps every run pending', async () => {
    const { repos } = await withRuns(2)
    expect(await reportPending(repos, nullTransport, 1_800_000_000_000)).toEqual({ sent: 0, stillPending: 2 })
  })

  it('a null event (no distance) marks the run none and sends nothing', async () => {
    const s = await setup()
    const run = await s.repos.runs.createManual({ source: 'timed', startedAt: 1_700_000_000_000, distanceM: 0, movingMs: 600_000, reportState: 'pending' })
    const { t, sent } = recorder('delivered')
    expect(await reportPending(s.repos, t, 1_800_000_000_000)).toEqual({ sent: 0, stillPending: 0 })
    expect(sent).toHaveLength(0)
    expect((await s.repos.runs.get(run.id))?.reportState).toBe('none')
  })

  it('with "Send runs to Repr" off nothing goes out', async () => {
    const { repos } = await withRuns(1)
    await repos.settings.set('reportToRepr', false)
    const { t, sent } = recorder('delivered')
    expect(await reportPending(repos, t, 1_800_000_000_000)).toEqual({ sent: 0, stillPending: 1 })
    expect(sent).toHaveLength(0)
  })

  it('the worker lock: two passes at once never send the same run twice', async () => {
    const { repos } = await withRuns(3)
    let inFlight = 0
    let peak = 0
    const { t, sent } = recorder(async () => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return 'delivered'
    })
    const [a, b, c] = await Promise.all([reportPending(repos, t, 1), reportPending(repos, t, 2), reportPending(repos, t, 3)])
    expect(peak).toBe(1)
    expect(sent).toHaveLength(3)
    expect(a.sent + b.sent + c.sent).toBe(3)
  })

  it('a run deleted while it waited is skipped', async () => {
    const { repos, ids } = await withRuns(1)
    await repos.runs.remove(ids[0])
    const { t, sent } = recorder('delivered')
    expect(await reportPending(repos, t, 1)).toEqual({ sent: 0, stillPending: 0 })
    expect(sent).toHaveLength(0)
  })
})

describe('sendRunNow (the "Send to Repr" tap)', () => {
  it('sets a never-reported run pending and sends that run alone', async () => {
    const { repos, ids } = await withRuns(2, { reportState: 'none' })
    const { t, sent } = recorder('delivered')
    const out = await sendRunNow(repos, ids[1], t, 1_800_000_000_000)
    expect(out).toEqual({ sent: 1, stillPending: 0 })
    expect(sent).toHaveLength(1)
    expect((await repos.runs.get(ids[1]))?.reportState).toBe('sent')
    expect((await repos.runs.get(ids[0]))?.reportState).toBe('none')
  })

  it('when the link does not open the run waits as pending', async () => {
    const { repos, ids } = await withRuns(1, { reportState: 'none' })
    const out = await sendRunNow(repos, ids[0], recorder('not_installed').t, 1)
    expect(out).toEqual({ sent: 0, stillPending: 1 })
    expect((await repos.runs.get(ids[0]))?.reportState).toBe('pending')
  })

  it('sends even with the setting off: an explicit tap is the runner\'s say', async () => {
    const { repos, ids } = await withRuns(1, { reportState: 'none' })
    await repos.settings.set('reportToRepr', false)
    expect((await sendRunNow(repos, ids[0], recorder('delivered').t, 1)).sent).toBe(1)
  })
})

describe('the flock-link transport', () => {
  type Sent = [string, string]
  const native = (answer: Awaited<ReturnType<FlockLinkSender['send']>> | Error) => {
    const calls: Sent[] = []
    const n: FlockLinkSender = {
      async send(pkg, json) {
        calls.push([pkg, json])
        if (answer instanceof Error) throw answer
        return answer
      },
    }
    return { n, calls }
  }
  /** One real event, as the worker builds it. */
  async function anEvent(): Promise<RunCompletedEvent> {
    const { repos } = await withRuns(1)
    const { t, sent } = recorder('delivered')
    await reportPending(repos, t, 1_800_000_000_000)
    return sent[0]
  }

  it('is absent without the native module (web, tests): the app then keeps nullTransport', () => {
    expect(createFlockLinkTransport(null)).toBeNull()
  })

  it('sends the event JSON to Repr\'s package and maps the answer', async () => {
    const event = await anEvent()
    for (const answer of ['delivered', 'not_installed', 'rejected'] as const) {
      const { n, calls } = native(answer)
      const t = createFlockLinkTransport(n)
      expect(await t?.send(event)).toBe(answer)
      expect(calls).toEqual([[REPR_PACKAGE, JSON.stringify(event)]])
    }
    expect(REPR_PACKAGE).toBe('com.repr.app')
  })

  it('a throwing module is an error, which leaves the run pending', async () => {
    const event = await anEvent()
    expect(await createFlockLinkTransport(native(new Error('boom')).n)?.send(event)).toBe('error')
  })

  it('drives the worker: delivered marks the run sent, not_installed and rejected leave it pending', async () => {
    const { repos, ids } = await withRuns(2)
    const t = createFlockLinkTransport(native('not_installed').n) as ReprTransport
    expect(await reportPending(repos, t, 1_800_000_000_000)).toEqual({ sent: 0, stillPending: 2 })
    const ok = createFlockLinkTransport(native('delivered').n) as ReprTransport
    expect(await reportPending(repos, ok, 1_800_000_000_000)).toEqual({ sent: 2, stillPending: 0 })
    expect((await repos.runs.get(ids[0]))?.reportState).toBe('sent')
  })

  it('an event over the provider\'s 64 KB goes without its splits; one that is still too big is rejected, never sent', async () => {
    const event = await anEvent()
    const bigSplits = { ...event, run: { ...event.run, splits: Array.from({ length: 1000 }, () => ({ note: 'x'.repeat(100) })) as never } }
    const json = eventJson(bigSplits)
    expect(json).not.toBeNull()
    expect(new TextEncoder().encode(json as string).length).toBeLessThanOrEqual(MAX_EVENT_BYTES)
    expect(JSON.parse(json as string).run.splits).toEqual([])

    const huge = { ...event, session: { ...event.session, name: 'y'.repeat(70_000) } }
    expect(eventJson(huge)).toBeNull()
    const { n, calls } = native('delivered')
    expect(await createFlockLinkTransport(n)?.send(huge)).toBe('rejected')
    expect(calls).toEqual([])
    // a normal event is sent as it is
    expect(eventJson(event)).toBe(JSON.stringify(event))
  })
})

describe('withFallback (the "Send to Repr" tap: flock-link first, the deep link when it cannot deliver)', () => {
  const event = {} as RunCompletedEvent
  const counted = (r: TransportResult | Error) => {
    let n = 0
    const t: ReprTransport = { async send() { n++; if (r instanceof Error) throw r; return r } }
    return { t, calls: () => n }
  }

  it('delivered by flock-link never opens Repr', async () => {
    const primary = counted('delivered')
    const fallback = counted('delivered')
    expect(await withFallback(primary.t, fallback.t).send(event)).toBe('delivered')
    expect(fallback.calls()).toBe(0)
  })

  it('anything but delivered falls back to the deep link and returns its answer', async () => {
    for (const r of ['not_installed', 'rejected', 'error', new Error('boom')] as const) {
      const primary = counted(r)
      const fallback = counted('delivered')
      expect(await withFallback(primary.t, fallback.t).send(event)).toBe('delivered')
      expect(primary.calls()).toBe(1)
      expect(fallback.calls()).toBe(1)
    }
    expect(await withFallback(counted('rejected').t, counted('not_installed').t).send(event)).toBe('not_installed')
  })

  it('without flock-link it is the deep link alone', async () => {
    const fallback = counted('delivered')
    expect(await withFallback(null, fallback.t).send(event)).toBe('delivered')
    expect(fallback.calls()).toBe(1)
  })
})
