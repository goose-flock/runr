// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The plan from Repr, without React. `repr.run.planned` v1 arrives through flock-link or the deep link
 * `runr://start?e=<base64url JSON>`; it is validated with `validateRunPlanned` from @goose/flock-events and stored in `local_kv` under
 * `plan.pending`.
 */
import {
  decodePayload,
  EVENT_RUN_PLANNED,
  runPlanFromPlanned,
  validateRunPlanned,
  type RunPlan,
  type RunPlannedEvent,
} from '@goose/flock-events'
import type { Repos } from '../data/repo'
import { localDate } from '../features/week/model'

export const PENDING_KEY = 'plan.pending'
/** `plan.done.<ref>` in local_kv: a plan whose run was done. Repr re-sending the same ref afterwards must not bring it back. */
export const doneKey = (ref: string): string => `plan.done.${ref}`

export interface PendingPlan {
  event: RunPlannedEvent
  /** Epoch ms when runr stored it. */
  receivedAt: number
}

export type AcceptResult = { ok: true; plan: PendingPlan } | { ok: false; errors: string[] }

/** Only the fields of the contract are kept, so nothing else that arrived in a link is ever stored. A coach reference never carries a
 *  `programDayId` (it names a real `program_day` row, and a coach day has none). */
function clean(e: RunPlannedEvent): RunPlannedEvent {
  const p = e.plan
  const out: RunPlannedEvent = {
    v: 1,
    type: EVENT_RUN_PLANNED,
    id: e.id,
    source: 'repr',
    issuedAt: e.issuedAt,
    ref: e.ref,
    date: e.date,
    title: e.title,
    plan: {
      kind: p.kind,
      ...(p.durationSec !== undefined ? { durationSec: p.durationSec } : null),
      ...(p.distanceM !== undefined ? { distanceM: p.distanceM } : null),
      ...(p.zone !== undefined ? { zone: p.zone } : null),
      ...(p.paceSecPerKm !== undefined ? { paceSecPerKm: [p.paceSecPerKm[0], p.paceSecPerKm[1]] as [number, number] } : null),
      ...(p.intervals !== undefined ? { intervals: { reps: p.intervals.reps, workSec: p.intervals.workSec, restSec: p.intervals.restSec } } : null),
    },
  }
  if (e.programDayId && !e.ref.startsWith('coach:')) out.programDayId = e.programDayId
  if (e.reason) out.reason = e.reason
  if (e.week) out.week = e.week.map((d) => ({ date: d.date, kind: d.kind, ...(d.distanceM !== undefined ? { distanceM: d.distanceM } : null), ...(d.durationSec !== undefined ? { durationSec: d.durationSec } : null) }))
  return out
}

/** The stored plan if it is still a valid event (a database written by an older build is dropped, never trusted). */
async function readStored(repos: Repos): Promise<PendingPlan | null> {
  const raw = await repos.local.get<PendingPlan | null>(PENDING_KEY, null)
  if (!raw || typeof raw !== 'object' || typeof raw.receivedAt !== 'number') return null
  const v = validateRunPlanned(raw.event)
  return v.ok ? { event: clean(v.event), receivedAt: raw.receivedAt } : null
}

// ── the waiting plan, in memory, so screens re-render when it changes ────────────

let bound: Repos | null = null
let current: PendingPlan | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

/** The repositories the module reads and writes. The hook binds it; `acceptPlan` does too. */
export function bindInbox(repos: Repos): void {
  if (bound === repos) return
  bound = repos
  void readStored(repos)
    .then((p) => {
      current = p
      notify()
    })
    .catch(() => {})
}

export function getPending(): PendingPlan | null {
  return current
}

export function subscribePending(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Its `date` (a local day) has ended. */
export function isExpired(p: PendingPlan, now: number, tzOffsetMin: number): boolean {
  return p.event.date < localDate(now, tzOffsetMin)
}

const DAY_MS = 86_400_000
/** A plan may not claim to be issued more than this far ahead of the clock. */
export const MAX_ISSUED_AHEAD_MS = DAY_MS
/** A plan may not be for a day more than this many days after today. */
export const MAX_DAYS_AHEAD = 7

/** Read `input` (an object, or the base64url text of a link) and check everything that needs no database: the contract, the clock and the
 *  day. Writes nothing. Used by `acceptPlan` and by the plan screen, which shows the plan before anything is stored. */
export function readPlan(input: unknown, now: number, tzOffsetMin: number): { ok: true; event: RunPlannedEvent } | { ok: false; errors: string[] } {
  const decoded = typeof input === 'string' ? decodePayload(input) : input
  if (decoded === null || decoded === undefined) return { ok: false, errors: ['The link did not hold a plan'] }
  const v = validateRunPlanned(decoded)
  if (!v.ok) return { ok: false, errors: v.errors }
  const event = clean(v.event)
  if (event.issuedAt > now + MAX_ISSUED_AHEAD_MS) return { ok: false, errors: ['That plan is dated in the future'] }
  const today = localDate(now, tzOffsetMin)
  if (event.date < today) return { ok: false, errors: ['That plan is for a day that has passed'] }
  if (event.date > localDate(now + MAX_DAYS_AHEAD * DAY_MS, tzOffsetMin)) return { ok: false, errors: ['That plan is for a day too far ahead'] }
  return { ok: true, event }
}

/** Read `input` with `readPlan`, drop it when invalid, expired (its `date` has ended), dated too far ahead or older than the waiting event
 *  (`issuedAt`), else store it in `plan.pending`. Never throws. */
export async function acceptPlan(repos: Repos, input: unknown, now: number, tzOffsetMin: number): Promise<AcceptResult> {
  try {
    bindInbox(repos)
    const r = readPlan(input, now, tzOffsetMin)
    if (!r.ok) return r
    const event = r.event
    if (await repos.local.get<boolean>(doneKey(event.ref), false)) return { ok: false, errors: ['That plan was already run'] }
    const waiting = await readStored(repos)
    if (waiting && waiting.event.issuedAt > event.issuedAt) return { ok: false, errors: ['A newer plan is already waiting'] }
    const plan: PendingPlan = { event, receivedAt: now }
    await repos.local.set(PENDING_KEY, plan)
    current = plan
    notify()
    return { ok: true, plan }
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.message : 'The plan could not be stored'] }
  }
}

/** The plan `ref` was run: remember it (so a re-sent plan is dropped by `acceptPlan`) and remove the waiting plan when it is that one. */
export async function consumePlan(repos: Repos, ref: string): Promise<void> {
  await repos.local.set(doneKey(ref), true)
  const raw = await repos.local.get<{ event?: { ref?: string } } | null>(PENDING_KEY, null)
  if (raw?.event?.ref === ref) {
    await repos.local.remove(PENDING_KEY)
    if (current?.event.ref === ref) {
      current = null
      notify()
    }
  }
}

/** "Just run" for one run, or the plan was used: removes `plan.pending`. */
export async function clearPendingPlan(): Promise<void> {
  current = null
  notify()
  if (bound) await bound.local.remove(PENDING_KEY)
}

/** Today's plan, a later day's (shown as NEXT, never started with Start), or one that has ended. */
export function planDay(p: PendingPlan | null, now: number, tzOffsetMin: number): 'none' | 'today' | 'later' | 'expired' {
  if (!p) return 'none'
  const today = localDate(now, tzOffsetMin)
  return p.event.date === today ? 'today' : p.event.date > today ? 'later' : 'expired'
}

/** The plan for today as runr's `RunPlan` (Repr's `ref`, kind, pace range, intervals), or null when the waiting plan is for a later day or
 *  there is none. `tzOffsetMin` is minutes east of UTC. */
export function planForToday(p: PendingPlan | null, now: number, tzOffsetMin: number): RunPlan | null {
  return planDay(p, now, tzOffsetMin) === 'today' && p ? runPlanFromPlanned(p.event) : null
}

/** The `programDayId` that travels beside the plan into `StartOptions` and `runs.create`: only a real `program_day` row, never a coach day. */
export function programDayIdFor(p: PendingPlan | null): string | undefined {
  return p && !p.event.ref.startsWith('coach:') ? p.event.programDayId : undefined
}
