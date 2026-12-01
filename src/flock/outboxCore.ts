// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The report out, without React Native. One worker at a time (a module-level lock)
 * turns `runs.pendingReports()` (Repr) and `runs.pendingNibbl()` (Nibbl) into `runr.run.completed` events and hands them to a transport.
 */
import type { RunCompletedEvent } from '@goose/flock-events'
import type { Repos, ReportState, RunRow } from '../data/repo'
import { deviceTzOffsetMin } from '../lib/format'
import { buildRunCompletedEvent } from './reprReport'

/** `delivered`: stored in Repr's inbox. `not_installed` / `rejected` / `error`: the run stays `pending`, nothing is shown. */
export type TransportResult = 'delivered' | 'not_installed' | 'rejected' | 'error'

export interface ReprTransport {
  send(event: RunCompletedEvent): Promise<TransportResult>
}

/** Until `@goose/flock-link` is wired in, nothing can be delivered: every run stays `pending`. */
export const nullTransport: ReprTransport = { send: async () => 'not_installed' }

export interface ReportOutcome {
  sent: number
  stillPending: number
}

// One worker at a time: a start, a Done and a foreground can all ask at once, and a run must never be sent twice in parallel.
let chain: Promise<unknown> = Promise.resolve()
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn)
  chain = next.catch(() => {})
  return next
}

type One = 'sent' | 'none' | 'waiting' | 'gone'

/** A pending Nibbl run older than this is dropped without sending: Nibbl ignores stale runs. */
export const NIBBL_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000

/** The two report targets. Each has its own state column, its own setting and its own transport; one never waits for the other. */
interface Lane {
  setting: 'reportToRepr' | 'reportToNibbl'
  pending(repos: Repos): Promise<RunRow[]>
  setState(repos: Repos, id: string, state: ReportState): Promise<void>
  /** True when a pending run is too old to send (it is marked `none` instead). */
  stale(run: RunRow, now: number): boolean
}

const reprLane: Lane = {
  setting: 'reportToRepr',
  pending: (repos) => repos.runs.pendingReports(),
  setState: (repos, id, state) => repos.runs.setReportState(id, state),
  stale: () => false,
}

const nibblLane: Lane = {
  setting: 'reportToNibbl',
  pending: (repos) => repos.runs.pendingNibbl(),
  setState: (repos, id, state) => repos.runs.setNibblState(id, state),
  stale: (run, now) => now - run.startedAt > NIBBL_MAX_AGE_MS,
}

async function sendOne(repos: Repos, lane: Lane, id: string, transport: ReprTransport, now: number): Promise<One> {
  const run = await repos.runs.get(id)
  if (!run) return 'gone'
  if (lane.stale(run, now)) {
    await lane.setState(repos, id, 'none')
    return 'none'
  }
  const event = buildRunCompletedEvent(run, now, { tzOffsetMin: deviceTzOffsetMin(now) })
  if (!event) {
    // Nothing to report (no distance or no time) is not an error: the run stays in runr only.
    await lane.setState(repos, id, 'none')
    return 'none'
  }
  let result: TransportResult
  try {
    result = await transport.send(event)
  } catch {
    result = 'error'
  }
  if (result !== 'delivered') return 'waiting'
  await lane.setState(repos, id, 'sent')
  return 'sent'
}

function pass(repos: Repos, lane: Lane, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  return locked(async () => {
    const pending = await lane.pending(repos)
    if (!pending.length) return { sent: 0, stillPending: 0 }
    if (!(await repos.settings.get(lane.setting))) return { sent: 0, stillPending: pending.length }
    let sent = 0
    let waiting = 0
    for (let i = 0; i < pending.length; i++) {
      const r = await sendOne(repos, lane, pending[i].id, transport, now)
      if (r === 'sent') sent++
      else if (r === 'waiting') {
        waiting = pending.length - i
        break
      }
    }
    return { sent, stillPending: waiting }
  })
}

/** Send every run pending for Repr; a `null` event (nothing to report) marks the run `none`. Runs on app start, on Done and when the app comes
 *  to the front. With "Send runs to Repr" off nothing goes out. After the first run the transport cannot take, the rest wait for the next pass. */
export function reportPending(repos: Repos, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  return pass(repos, reprLane, transport, now)
}

/** The same pass for Nibbl: the same event, its own state, the "Send runs to Nibbl" setting. A pending run that started more than 3 days ago
 *  becomes `none` without being sent. Independent of Repr: one being absent or rejecting never holds the other. */
export function reportPendingNibbl(repos: Repos, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  return pass(repos, nibblLane, transport, now)
}

/** "Send to Repr" on an unreported run: sets it `pending`, then sends that run alone (an explicit tap sends regardless of the setting). */
export function sendRunNow(repos: Repos, runId: string, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  return locked(async () => {
    await repos.runs.setReportState(runId, 'pending')
    const r = await sendOne(repos, reprLane, runId, transport, now)
    return { sent: r === 'sent' ? 1 : 0, stillPending: r === 'waiting' ? 1 : 0 }
  })
}
