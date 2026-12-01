// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What home shows, decided by pure functions: the state priority, the plan block (today, next, none), the slab
 * and the pills of each state. The screen (HomeScreen.tsx) only draws what these say.
 */
import type { RunPlan, RunPlannedEvent } from '@goose/flock-events'
import { runPlanFromPlanned } from '@goose/flock-events'
import { advanceLock, INITIAL_LOCK, type LockState } from '../../engine/lock'
import { fmtDay, type Units } from '../../lib/format'
import type { LocationAccess } from '../../run/permissions'
import type { LocationLike } from '../../run/samples'
import { toSample } from '../../run/samples'
import { planTitle } from './planTitle'

export type HomeKind =
  /** An interrupted run exists: the Resume screen replaces everything (2.5). */
  | 'resume'
  /** Location permission denied or blocked (2.1.4). */
  | 'permission'
  /** The phone's location switch is off (2.1.4). */
  | 'phone_off'
  /** No runs and the welcome not seen (2.1.3). */
  | 'first'
  /** The normal home (with or without a plan). */
  | 'week'

export interface HomeStateInput {
  interrupted: boolean
  access: LocationAccess
  hasRuns: boolean
  welcomeSeen: boolean
}

/** Priority: resume > location states > first launch > the week. */
export function homeState(i: HomeStateInput): HomeKind {
  if (i.interrupted) return 'resume'
  if (i.access === 'denied' || i.access === 'blocked') return 'permission'
  if (i.access === 'services_off') return 'phone_off'
  if (!i.hasRuns && !i.welcomeSeen) return 'first'
  return 'week'
}

/** The plan block: today's plan with its reason, a later day's plan, or nothing. */
export type PlanBlock =
  | { kind: 'today'; plan: RunPlan; title: string; reason: string | null; programDayId: string | undefined }
  | { kind: 'next'; plan: RunPlan; title: string; reason: string | null; label: string }
  | { kind: 'none' }

/** `YYYY-MM-DD` of an instant in the device zone. */
export function localDate(ms: number, tzOffsetMin: number): string {
  return new Date(ms + tzOffsetMin * 60_000).toISOString().slice(0, 10)
}

/** `programDayId` only for a real `program_day` row, never for a coach reference. */
export function programDayFor(event: RunPlannedEvent | null | undefined): string | undefined {
  if (!event?.programDayId || event.ref.startsWith('coach:')) return undefined
  return event.programDayId
}

/**
 * `today` is what `planForToday()` (src/flock/inbox.ts) says, or null. A waiting plan whose `date` is later than today is the NEXT block and does
 * not start with the slab; no plan, or one that ended, is `none`.
 */
export function planBlock(pending: { event: RunPlannedEvent } | null, today: RunPlan | null, now: number, tzOffsetMin: number, units: Units): PlanBlock {
  if (!pending) return { kind: 'none' }
  const event = pending.event
  const reason = event.reason?.trim() ? event.reason.trim() : null
  if (today) return { kind: 'today', plan: today, title: planTitle(today, units), reason, programDayId: programDayFor(event) }
  if (event.date > localDate(now, tzOffsetMin)) {
    const plan = runPlanFromPlanned(event)
    const [y, m, d] = event.date.split('-').map(Number)
    return { kind: 'next', plan, title: planTitle(plan, units), reason, label: `NEXT · ${fmtDay(Date.UTC(y, m - 1, d), 0)} · FROM REPR` }
  }
  return { kind: 'none' }
}

export interface GpsLine {
  dot: 'live' | 'ring' | 'hollow' | 'red'
  label: string
}

/** The GPS line under the date (2.1 item 2). `accuracyM` is the last fix's, null before the first; `ready` is `advanceLock`'s verdict. */
export function gpsLine(kind: HomeKind, ready: boolean, accuracyM: number | null): GpsLine | null {
  if (kind === 'resume' || kind === 'first') return null
  if (kind === 'permission' || kind === 'phone_off') return { dot: 'red', label: "CAN'T RECORD YET" }
  if (ready) return { dot: 'live', label: 'GPS READY' }
  if (accuracyM !== null) return { dot: 'ring', label: `LOCKING GPS · ±${Math.round(accuracyM)} M` }
  return { dot: 'hollow', label: 'NO GPS YET' }
}

/** Feed fixes to `advanceLock` the way the recorder will: ready once three fixes of 20 m or better sit together. */
export function advanceHomeLock(state: LockState, fix: LocationLike): { ready: boolean; state: LockState; accuracyM: number | null } {
  const sample = toSample(fix)
  const r = advanceLock(state, sample)
  return { ready: r.ready, state: r.state, accuracyM: sample.accuracy }
}

export const INITIAL_HOME_LOCK: LockState = INITIAL_LOCK

export interface HomeSlab {
  label: string
  figure: string
  action: 'start' | 'allow_location' | 'open_app_settings' | 'turn_on_location' | 'resume'
}

/** The slab of each state (2.1, 2.1.3, 2.1.4, 2.5). */
export function homeSlab(kind: HomeKind, access: LocationAccess, block: PlanBlock, resumeDistance?: string): HomeSlab {
  switch (kind) {
    case 'resume':
      return { label: `CARRIES ON FROM ${resumeDistance ?? ''}`.trim(), figure: 'Resume run', action: 'resume' }
    case 'permission':
      return access === 'blocked'
        ? { label: "OPENS RUNR'S SETTINGS", figure: 'Allow location', action: 'open_app_settings' }
        : { label: 'ASKS FOR LOCATION', figure: 'Allow location', action: 'allow_location' }
    case 'phone_off':
      return { label: "OPENS THE PHONE'S LOCATION SETTINGS", figure: 'Turn on location', action: 'turn_on_location' }
    case 'first':
      return { label: 'ASKS FOR LOCATION, THEN RECORDS', figure: 'Start', action: 'start' }
    case 'week':
      return { label: 'STARTS THE RUN', figure: block.kind === 'today' ? block.title : 'Just run', action: 'start' }
  }
}

/** Which pills sit above the slab. */
export function homePills(kind: HomeKind, hasAlternative: boolean): Array<'target' | 'alternative' | 'time_only' | 'save' | 'discard'> {
  switch (kind) {
    case 'resume':
      return ['save', 'discard']
    case 'permission':
      return ['time_only']
    case 'phone_off':
      return []
    case 'first':
      return ['target']
    case 'week':
      return hasAlternative ? ['alternative', 'target'] : ['target']
  }
}

/** "11 MIN AGO" / "2 H 5 MIN AGO" for the Resume screen. */
export function agoText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000))
  if (min < 1) return 'JUST NOW'
  if (min < 60) return `${min} MIN AGO`
  const h = Math.floor(min / 60)
  return `${h} H${min % 60 ? ` ${min % 60} MIN` : ''} AGO`
}

/** The gap the Resume screen says it will mark: "11 minutes". */
export function gapText(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'}`
  const h = Math.floor(min / 60)
  const m = min % 60
  return `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} minute${m === 1 ? '' : 's'}` : ''}`
}
