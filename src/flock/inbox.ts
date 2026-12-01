// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The plan from Repr. `repr.run.planned` v1 arrives through flock-link or the deep link `runr://start?e=<base64url JSON>`; it is
 * validated with `validateRunPlanned` from @goose/flock-events and stored in `local_kv` under `plan.pending`.
 * The logic is in inboxCore.ts (no React, so it runs under vitest); this file adds the hook.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useRepos } from '../app/_db'
import { deviceTzOffsetMin } from '../lib/format'
import { bindInbox, getPending, isExpired, subscribePending, type PendingPlan } from './inboxCore'

export {
  acceptPlan,
  bindInbox,
  clearPendingPlan,
  isExpired,
  planDay,
  planForToday,
  programDayIdFor,
  readPlan,
  type AcceptResult,
  type PendingPlan,
} from './inboxCore'

/** The waiting plan, live (null: none, or expired). Re-renders when a plan is accepted or cleared, and when the app comes to the front
 *  (a plan can expire overnight). */
export function usePendingPlan(): PendingPlan | null {
  const repos = useRepos()
  const [, tick] = useState(0)
  useEffect(() => {
    bindInbox(repos)
    const sub = AppState.addEventListener('change', (s) => s === 'active' && tick((n) => n + 1))
    return () => sub.remove()
  }, [repos])
  const p = useSyncExternalStore(subscribePending, getPending, getPending)
  // eslint-disable-next-line react-hooks/purity
  return p && !isExpired(p, Date.now(), deviceTzOffsetMin()) ? p : null
}
