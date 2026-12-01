// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlan } from '@goose/flock-events'

/** What the Set a target sheet chose. Distances and times are SI: metres, seconds. */
export type TargetChoice =
  | { kind: 'time'; durationSec: number }
  | { kind: 'distance'; distanceM: number }
  | { kind: 'run_walk'; reps: number; runSec: number; walkSec: number }

/** [fast, slow] seconds per km. */
export type PaceRange = [fast: number, slow: number]

/** The `RunPlan` for a choice. time -> `durationSec`; distance -> `distanceM`; run/walk -> `kind: 'run_walk'` with
 *  `intervals: { reps, workSec: runSec, restSec: walkSec }` and the total `durationSec`; `paceRangeSecPerKm` only when `paceRange` is given
 *  (the switch is on). Over a Repr plan for today it keeps `ref` (the `programDayId` travels beside the plan, from the waiting event) and sets
 *  `description: 'Own target'`, so Repr counts the run on its day. Pure. */
export function targetPlan(choice: TargetChoice, today: RunPlan | null, paceRange: PaceRange | null): RunPlan {
  const plan: RunPlan = {}
  if (choice.kind === 'time') plan.durationSec = Math.round(choice.durationSec)
  else if (choice.kind === 'distance') plan.distanceM = Math.round(choice.distanceM)
  else {
    plan.kind = 'run_walk'
    plan.intervals = { reps: choice.reps, workSec: Math.round(choice.runSec), restSec: Math.round(choice.walkSec) }
    plan.durationSec = choice.reps * Math.round(choice.runSec + choice.walkSec)
  }
  if (paceRange) plan.paceRangeSecPerKm = [paceRange[0], paceRange[1]]
  if (today?.ref) {
    plan.ref = today.ref
    plan.description = 'Own target'
  }
  return plan
}
