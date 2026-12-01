// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What a `runr://start?e=` link carries, as words for the screen that asks before the plan is stored. Pure of React Native: vitest runs it
 * directly.
 */
import { runPlanFromPlanned, type RunPlannedEvent } from '@goose/flock-events'
import { planTitle } from '../features/ready/planTitle'
import { fmtDay, type Units } from '../lib/format'

export interface PlanPreview {
  /** "SUN 22 NOV", as the app writes a day. */
  day: string
  /** The plan's distance or time: "Easy 5 km", "Tempo 25 min", "5 × 4 min". */
  title: string
  /** Repr's reason line, or null when the plan has none. */
  reason: string | null
}

export function planPreview(event: RunPlannedEvent, units: Units): PlanPreview {
  const [y, m, d] = event.date.split('-').map(Number)
  const reason = event.reason?.trim()
  return { day: fmtDay(Date.UTC(y, m - 1, d), 0), title: planTitle(runPlanFromPlanned(event), units), reason: reason ? reason : null }
}
