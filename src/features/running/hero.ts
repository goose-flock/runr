// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlan } from '@goose/flock-events'

/** The one 168 px figure on Running. */
export type HeroKind = 'distance' | 'time' | 'rep'

/** The run's shape, the key of `ui.hero.<key>` in `local_kv`. */
export type HeroKey = 'intervals' | 'distance' | 'time' | 'free'

export interface HeroInput {
  plan: RunPlan | null
  /** A time-only run (no GPS at all). */
  timed: boolean
  /** The recording's GPS state; 'silence', 'off' and 'stopped' force time for as long as they last. */
  gps: 'ok' | 'locking' | 'silence' | 'off' | 'stopped'
  /** What the runner last promoted for this shape, if anything. */
  remembered: HeroKind | null
}

export function heroKey(plan: RunPlan | null): HeroKey {
  if (plan?.intervals || plan?.kind === 'intervals' || plan?.kind === 'run_walk') return 'intervals'
  if (plan?.distanceM) return 'distance'
  if (plan?.durationSec) return 'time'
  return 'free'
}

/** The default hero of a run's shape, before the runner promoted anything. */
export function defaultHero(plan: RunPlan | null): HeroKind {
  const key = heroKey(plan)
  return key === 'intervals' ? 'rep' : key === 'time' ? 'time' : 'distance'
}

/** What a runner may promote for this shape: the rep countdown only exists on intervals and run/walk. */
export function canPromote(plan: RunPlan | null, hero: HeroKind): boolean {
  return hero !== 'rep' || heroKey(plan) === 'intervals'
}

/** Intervals and run/walk -> the rep countdown; a distance target -> distance; a time target -> time; Just run -> distance. A time-only run,
 *  a GPS silence, location off or stopped -> time for as long as it lasts (never remembered). Otherwise what the runner promoted for this
 *  shape wins over the default. Pure. */
export function heroFor(input: HeroInput): HeroKind {
  if (input.timed || input.gps === 'silence' || input.gps === 'off' || input.gps === 'stopped') return 'time'
  if (input.remembered && canPromote(input.plan, input.remembered)) return input.remembered
  return defaultHero(input.plan)
}
