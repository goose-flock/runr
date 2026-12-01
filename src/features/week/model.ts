// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The week behind the eggs. Pure: loads, the waiting Repr plan and the clock in, a model out.
 */
import { weekTotals, type RunLoad } from '../../engine/readiness'
import type { PendingPlan } from '../../flock/inbox'
import { toUnits, type Units } from '../../lib/format'

/** Monday-first single letter labels (M T W T F S S). */
export type WeekLabel = 'M' | 'T' | 'W' | 'F' | 'S'

export interface WeekEggDay {
  label: WeekLabel
  /** Distance in the runner's unit: done days from the runs, planned days from the plan; null for a rest day or a planned day without a distance. */
  km: number | null
  /** done: filled Air; now: today's ring (today's planned run, not yet run); planned: hollow, sized by its planned km; rest: blank. */
  state: 'done' | 'now' | 'planned' | 'rest'
  today: boolean
}

export interface WeekModel {
  days: WeekEggDay[]
  /** Distance run so far this Monday week, metres. */
  soFarM: number
  /** Done so far + today's planned km if not yet run + later planned days; null when a planned day still to come has no distance (or nothing is planned). */
  plannedTotalM: number | null
  /** Epoch ms of the Monday 00:00 (device zone) that starts the week. */
  weekStart: number
}

const DAY = 86_400_000
const LABELS: WeekLabel[] = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

/** "YYYY-MM-DD" of the local day that holds `ms`. */
export function localDate(ms: number, tzOffsetMin: number): string {
  const d = new Date(ms + tzOffsetMin * 60_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

interface PlannedDay {
  distanceM?: number
  durationSec?: number
}

/** The planned run days the event knows, by local date. `week` wins; without it the event's own day counts. */
function plannedByDate(plan: PendingPlan | null): Map<string, PlannedDay> {
  const out = new Map<string, PlannedDay>()
  if (!plan) return out
  const ev = plan.event
  for (const d of ev.week ?? []) out.set(d.date, { distanceM: d.distanceM, durationSec: d.durationSec })
  // The event's own plan is the freshest word on its day (week entries may be coarser).
  const own: PlannedDay = {}
  if (ev.plan.distanceM !== undefined) own.distanceM = ev.plan.distanceM
  if (ev.plan.durationSec !== undefined) own.durationSec = ev.plan.durationSec
  out.set(ev.date, { ...out.get(ev.date), ...own })
  return out
}

/** The week behind the eggs (home and Runs). Monday start in the device zone (`tzOffsetMin`, minutes east of UTC). `plan` is the waiting
 *  Repr plan (its `week` gives the planned days); null for the Runs screen. */
export function weekModel(loads: RunLoad[], plan: PendingPlan | null, now: number, tzOffsetMin: number, units: Units): WeekModel {
  const { weekStart } = weekTotals(loads, now, tzOffsetMin)
  const todayIndex = Math.min(6, Math.max(0, Math.floor((now - weekStart) / DAY)))
  const planned = plannedByDate(plan)

  const doneM: number[] = [0, 0, 0, 0, 0, 0, 0]
  let soFarM = 0
  for (const r of loads) {
    const i = Math.floor((r.startedAt - weekStart) / DAY)
    if (i < 0 || i > 6) continue
    doneM[i] += r.distanceM
    soFarM += r.distanceM
  }

  let plannedLeftM = 0
  let plannedAny = false
  let plannedUnknown = false
  const days: WeekEggDay[] = LABELS.map((label, i) => {
    const today = i === todayIndex
    const p = planned.get(localDate(weekStart + i * DAY, tzOffsetMin))
    if (p) plannedAny = true
    if (doneM[i] > 0) return { label, km: toUnits(doneM[i], units), state: 'done', today }
    if (p && i >= todayIndex) {
      if (p.distanceM !== undefined) plannedLeftM += p.distanceM
      else plannedUnknown = true
      return { label, km: p.distanceM !== undefined ? toUnits(p.distanceM, units) : null, state: today ? 'now' : 'planned', today }
    }
    // A planned day that passed unrun is a rest day: blank, never red.
    return { label, km: null, state: 'rest', today }
  })

  return { days, soFarM, plannedTotalM: plannedAny && !plannedUnknown ? soFarM + plannedLeftM : null, weekStart }
}

/** Egg height in px: the square root of the km between 20 px (3 km and under) and 64 px (the week's largest day, at least 15 km). */
export function eggHeight(km: number | null, scaleMaxKm: number): number {
  if (km === null || km <= 3) return 20
  const max = Math.max(15, scaleMaxKm)
  const t = (Math.sqrt(km) - Math.sqrt(3)) / (Math.sqrt(max) - Math.sqrt(3))
  return Math.round(20 + 44 * Math.min(1, Math.max(0, t)))
}

/** The figure over an egg: two decimals for a done day, whole km for a planned one ("6.02", "16"). */
export function eggFigure(day: WeekEggDay): string | null {
  if (day.km === null) return null
  if (day.state === 'done') return day.km.toFixed(2)
  return String(Math.round(day.km))
}
