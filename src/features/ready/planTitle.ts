// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlan } from '@goose/flock-events'
import { defaultRunName } from '../../engine/naming'
import { METRES_PER_MILE } from '../../lib/format'

const trim1 = (v: number): string => String(Math.round(v * 10) / 10)

function distanceWords(m: number, units: 'km' | 'mi'): string {
  return `${trim1(units === 'mi' ? m / METRES_PER_MILE : m / 1000)} ${units}`
}

function minutes(sec: number): string {
  return `${Math.max(1, Math.round(sec / 60))} min`
}

/** A segment length: whole minutes as "4 min", anything else in seconds ("90 s"). */
function segment(sec: number): string {
  return sec % 60 === 0 ? `${sec / 60} min` : `${sec} s`
}

const KIND_WORD: Record<NonNullable<RunPlan['kind']>, string> = {
  easy: 'Easy',
  long: 'Long',
  recovery: 'Recovery',
  tempo: 'Tempo',
  intervals: 'Intervals',
  run_walk: 'Run/walk',
}

/** The plan as a title: "Easy 5 km", "Long 16 km", "Recovery 20 min", "Tempo 25 min",
 *  "5 × 4 min", "Run/walk 30 min", an own target "8 km" or "30 min". Distance wins over duration; miles when `units` is 'mi'. Pure. */
export function planTitle(plan: RunPlan, units: 'km' | 'mi'): string {
  const iv = plan.intervals
  if (iv && iv.reps > 0 && plan.kind !== 'run_walk') return `${iv.reps} × ${segment(iv.workSec)}`
  const amount = plan.distanceM
    ? distanceWords(plan.distanceM, units)
    : plan.durationSec
      ? minutes(plan.durationSec)
      : iv && iv.reps > 0
        ? minutes(iv.reps * (iv.workSec + iv.restSec))
        : null
  if (!plan.kind) return amount ?? 'Just run'
  const word = KIND_WORD[plan.kind]
  return amount ? `${word} ${amount}` : word
}

/** The plan as words for a sentence: "30 min easy", "5 km easy", "16 km long", "5 × 4 min", "8 km" (Finish: "Planned 30 min easy · ran 31:02"). */
export function planPhrase(plan: RunPlan, units: 'km' | 'mi'): string {
  const title = planTitle(plan, units)
  if (!plan.kind || plan.kind === 'intervals') return title
  const word = KIND_WORD[plan.kind]
  const rest = title.slice(word.length).trim()
  return rest ? `${rest} ${word.toLowerCase()}` : word.toLowerCase()
}

/** The plan in the Running status row and on the lock-screen card: "EASY · 5 KM", "5 × 4 MIN", "RUN/WALK · 20 MIN", or "JUST RUN". */
export function planStatusLabel(plan: RunPlan | null, units: 'km' | 'mi'): string {
  if (!plan) return 'JUST RUN'
  const iv = plan.intervals
  if (iv && iv.reps > 0 && plan.kind !== 'run_walk') return planTitle(plan, units).toUpperCase()
  const title = planTitle(plan, units)
  if (!plan.kind) return title === 'Just run' ? 'JUST RUN' : title.toUpperCase()
  const word = KIND_WORD[plan.kind]
  return (title === word ? word : `${word} · ${title.slice(word.length + 1)}`).toUpperCase()
}

const NAME_WORD: Record<NonNullable<RunPlan['kind']>, string> = {
  easy: 'Easy run',
  long: 'Long run',
  recovery: 'Recovery run',
  tempo: 'Tempo run',
  intervals: 'Intervals',
  run_walk: 'Run/walk',
}

/** The same words without the number, for run names on Finish and Runs: "Long run", "Easy run", "Intervals", "Run/walk";
 *  no kind: `defaultRunName(startedAt, tzOffsetMin)`. Pure. */
export function planRunName(plan: RunPlan | null | undefined, startedAt: number, tzOffsetMin: number): string {
  return plan?.kind ? NAME_WORD[plan.kind] : defaultRunName(startedAt, tzOffsetMin)
}
