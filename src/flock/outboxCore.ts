// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The report out, without React Native. One worker at a time (a module-level lock)
 * turns `runs.pendingReports()` into `runr.run.completed` events and hands them to a transport.
 */
import type { RunCompletedEvent } from '@goose/flock-events'
import type { Repos } from '../data/repo'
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

async function sendOne(repos: Repos, id: string, transport: ReprTransport, now: number): Promise<One> {
  const run = await repos.runs.get(id)
  if (!run) return 'gone'
  const event = buildRunCompletedEvent(run, now, { tzOffsetMin: deviceTzOffsetMin(now) })
  if (!event) {
    // Nothing to report (no distance or no time) is not an error: the run stays in runr only.
    await repos.runs.setReportState(id, 'none')
    return 'none'
  }
  let result: TransportResult
  try {
    result = await transport.send(event)
  } catch {
    result = 'error'
  }
  if (result !== 'delivered') return 'waiting'
  await repos.runs.setReportState(id, 'sent')
  return 'sent'
}

/** Send every pending run; a `null` event (nothing to report) marks the run `none`. Runs on app start, on Done and when the app comes to the
 *  front. With "Send runs to Repr" off nothing goes out. After the first run the transport cannot take, the rest wait for the next pass. */
export function reportPending(repos: Repos, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  return locked(async () => {
    const pending = await repos.runs.pendingReports()
    if (!pending.length) return { sent: 0, stillPending: 0 }
    if (!(await repos.settings.get('reportToRepr'))) return { sent: 0, stillPending: pending.length }
    let sent = 0
    let waiting = 0
    for (let i = 0; i < pending.length; i++) {
      const r = await sendOne(repos, pending[i].id, transport, now)
      if (r === 'sent') sent++
      else if (r === 'waiting') {
        waiting = pending.length - i
        break
      }
    }
    return { sent, stillPending: waiting }
  })
}

/** "Send to Repr" on an unreported run: sets it `pending`, then sends that run alone (an explicit tap sends regardless of the setting). */
export function sendRunNow(repos: Repos, runId: string, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  return locked(async () => {
    await repos.runs.setReportState(runId, 'pending')
    const r = await sendOne(repos, runId, transport, now)
    return { sent: r === 'sent' ? 1 : 0, stillPending: r === 'waiting' ? 1 : 0 }
  })
}
