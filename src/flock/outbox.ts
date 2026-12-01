// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The report out. One worker at a time (a module-level lock) turns `runs.pendingReports()` into `runr.run.completed` events and
 * hands them to a transport. The worker is in outboxCore.ts (no React Native, so vitest runs it).
 */
import { Linking } from 'react-native'
import type { Repos } from '../data/repo'
import { flockLinkNative } from './flockLinkNative'
import { createFlockLinkTransport, NIBBL_PACKAGE, withFallback } from './flockLinkTransport'
import { reprDeepLink } from './reprReport'
import { nullTransport, reportPending as reportPendingRepr, reportPendingNibbl, sendRunNow, type ReportOutcome, type ReprTransport } from './outboxCore'

export { nullTransport, reportPendingNibbl, sendRunNow, type ReportOutcome, type ReprTransport, type TransportResult } from './outboxCore'

/** `@goose/flock-link` when the module is on the phone (Android build), else null. */
const flockLinkTransport = createFlockLinkTransport(flockLinkNative)

/** The same module aimed at Nibbl. Flock-link only: there is no deep-link fallback for Nibbl. */
const nibblFlockLinkTransport = createFlockLinkTransport(flockLinkNative, NIBBL_PACKAGE)

/** The transport the app uses on its own (start, Done, foreground): flock-link, which stores the event in Repr's inbox while Repr is closed.
 *  Without the module (web, tests) nothing can be delivered silently and every run stays `pending`. */
export function getTransport(): ReprTransport {
  return flockLinkTransport ?? nullTransport
}

export function getNibblTransport(): ReprTransport {
  return nibblFlockLinkTransport ?? nullTransport
}

/** Both report passes, Repr first, then Nibbl. Each has its own state, so one failing never holds the other. */
export async function reportPending(repos: Repos, transport: ReprTransport, now: number): Promise<ReportOutcome> {
  const repr = await reportPendingRepr(repos, transport, now)
  const nibbl = await reportPendingNibbl(repos, getNibblTransport(), now)
  return { sent: repr.sent + nibbl.sent, stillPending: repr.stillPending + nibbl.stillPending }
}

/** The deep link `repr://runr/report?e=`: used only on an explicit "Send to Repr" tap, when flock-link cannot deliver (or is absent). It opens
 *  Repr, so it is never used automatically: switching apps behind the runner's back is not allowed. `delivered` = the link opened. */
export const deepLinkTransport: ReprTransport = {
  async send(event) {
    let url: string
    try {
      url = reprDeepLink(event)
    } catch {
      return 'rejected'
    }
    try {
      await Linking.openURL(url)
      return 'delivered'
    } catch {
      return 'not_installed'
    }
  },
}

/** What a tap on "Send to Repr" uses: flock-link first, and the deep link (which opens Repr) on anything but `delivered`. */
export function getTapTransport(): ReprTransport {
  return withFallback(flockLinkTransport, deepLinkTransport)
}

/** "Send to Repr" on an unreported run: sets it `pending`, then runs the worker for that run. `transport` defaults to the tap transport. */
export function sendNow(repos: Repos, runId: string, transport: ReprTransport = getTapTransport()): Promise<ReportOutcome> {
  return sendRunNow(repos, runId, transport, Date.now())
}
