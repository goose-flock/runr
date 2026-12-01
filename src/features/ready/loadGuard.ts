// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlan } from '@goose/flock-events'
import { readiness, weekTotals, type RunLoad } from '../../engine/readiness'
import { METRES_PER_MILE, type Units } from '../../lib/format'
import { planTitle } from './planTitle'

/** What home says about the week's load. Non-medical sentences only. */
export type LoadLine =
  | {
      kind: 'guard'
      level: 'up' | 'high'
      /** The last 7 days, metres. */
      weekM: number
      /** The usual week: `readiness().baselineWeekM`. */
      usualM: number
      /** Percent above the usual, rounded (33 for +33 %). */
      pct: number
      sentence: string
      /** Only with today's plan: "Run 3 km instead" and its plan (keeps Repr's `ref` and programDayId). */
      alternative?: { label: string; plan: RunPlan }
    }
  | {
      kind: 'track' | 'bigger' | 'usual'
      sentence: string
      /** The last three full Monday weeks, metres, oldest first. */
      weeksM: number[]
    }

export interface LoadGuardOptions {
  /** The runner's unit for the numbers in the sentences and the alternative (default km). */
  units?: Units
  /** The planned total of the week from Repr's week (`weekModel().plannedTotalM`); null or absent: no Repr week is known. */
  plannedTotalM?: number | null
}

const DAY = 86_400_000
export const GATE_MIN_AGE_DAYS = 21
export const GATE_MIN_BASELINE_WEEKS = 3
export const RATIO_UP = 1.3
export const RATIO_HIGH = 1.5

const unitM = (units: Units): number => (units === 'mi' ? METRES_PER_MILE : 1000)
const whole = (m: number, units: Units): number => Math.round(m / unitM(units))

/** The history gate: a new user's second run is never a "spike". */
function passesGate(loads: RunLoad[], now: number): boolean {
  const past = loads.filter((r) => r.startedAt <= now)
  if (!past.length) return false
  const oldest = Math.min(...past.map((r) => r.startedAt))
  if (now - oldest < GATE_MIN_AGE_DAYS * DAY) return false
  // Four 7-day windows over days 8 to 35 back; runs must fall in at least three of them.
  let weeks = 0
  for (let i = 1; i <= 4; i++) {
    const to = now - i * 7 * DAY
    if (past.some((r) => r.startedAt > to - 7 * DAY && r.startedAt <= to)) weeks++
  }
  return weeks >= GATE_MIN_BASELINE_WEEKS
}

/** The last three full Monday weeks, oldest first. */
function lastThreeWeeks(loads: RunLoad[], now: number, tz: number): number[] {
  const ws = weekTotals(loads, now, tz).weekStart
  return [3, 2, 1].map((i) => {
    const from = ws - i * 7 * DAY
    return loads.filter((r) => r.startedAt >= from && r.startedAt < from + 7 * DAY).reduce((a, r) => a + r.distanceM, 0)
  })
}

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)

function sentenceFor(level: 'up' | 'high', pct: number, plan: RunPlan | null, units: Units): string {
  if (level === 'high') return `This week is ${pct} % above your usual. Keep today easy.`
  const kind = plan?.kind
  if (plan && (kind === 'easy' || kind === 'recovery' || kind === 'run_walk')) return `Today's ${lower(planTitle(plan, units))} fits. If your legs feel heavy, run less or rest.`
  if (plan && (kind === 'tempo' || kind === 'intervals' || kind === 'long')) return `Today's ${kind === 'long' ? 'long run' : kind} comes on top of a big week. Easy is fine too.`
  return 'A bigger week than usual. Keep today easy.'
}

/** A shorter run of the same kind, only with today's plan: 25 % less distance (at least 2), time to 5 min (at least 10), reps minus two (at least 2). */
function alternativeFor(plan: RunPlan, units: Units): { label: string; plan: RunPlan } | null {
  const iv = plan.intervals
  if (iv && iv.reps > 2) {
    const reps = Math.max(2, iv.reps - 2)
    if (reps < iv.reps) return { label: `Run ${reps} reps instead`, plan: { ...plan, intervals: { ...iv, reps } } }
    return null
  }
  if (plan.distanceM) {
    const v = plan.distanceM / unitM(units)
    const n = Math.max(2, Math.floor(v * 0.75))
    if (n >= v) return null
    const { durationSec: _d, ...rest } = plan
    return { label: `Run ${n} ${units} instead`, plan: { ...rest, distanceM: n * unitM(units) } }
  }
  if (plan.durationSec && !iv) {
    const min = plan.durationSec / 60
    const n = Math.max(10, Math.floor((min * 0.75) / 5) * 5)
    if (n >= min) return null
    return { label: `Run ${n} min instead`, plan: { ...plan, durationSec: n * 60 } }
  }
  return null
}

/** Silent (null) until the history gate passes: the oldest run at least 21 days old and runs in at least 3 of the 4
 *  baseline weeks. `ratio >= 1.5` is 'high', `1.3 <= ratio < 1.5` is 'up'. Pure. */
export function loadGuard(loads: RunLoad[], now: number, tzOffsetMin: number, todayPlan: RunPlan | null, opts: LoadGuardOptions = {}): LoadLine | null {
  const units = opts.units ?? 'km'
  if (!passesGate(loads, now)) return null
  const r = readiness(loads, now)
  if (r.ratio === null || r.baselineWeekM <= 0) return null
  const ratio = r.ratio
  if (ratio >= RATIO_UP) {
    const level = ratio >= RATIO_HIGH ? 'high' : 'up'
    const pct = Math.round((ratio - 1) * 100)
    const alternative = todayPlan ? alternativeFor(todayPlan, units) : null
    return {
      kind: 'guard',
      level,
      weekM: r.weekDistanceM,
      usualM: r.baselineWeekM,
      pct,
      sentence: sentenceFor(level, pct, todayPlan, units),
      ...(alternative ? { alternative } : {}),
    }
  }
  const weeksM = lastThreeWeeks(loads, now, tzOffsetMin)
  const usualM = weeksM.reduce((a, b) => a + b, 0) / weeksM.length
  const planned = opts.plannedTotalM ?? null
  if (planned !== null) {
    if (planned <= usualM * RATIO_UP) {
      return { kind: 'track', weeksM, sentence: `Your last three weeks: ${weeksM.map((m) => whole(m, units)).join(', ')} ${units}.` }
    }
    return { kind: 'bigger', weeksM, sentence: `${Math.round((planned / unitM(units)) * 10) / 10} ${units} planned. Your usual is about ${whole(usualM, units)} ${units}.` }
  }
  return { kind: 'usual', weeksM, sentence: `About ${whole(usualM, units)} ${units} a week over the last three weeks.` }
}
