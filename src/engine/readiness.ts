// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Readiness and weekly progress, the part of the earlier app's dashboard/analysis worth keeping: how this week compares
 * with the last four, and whether the next run should be easy. Pure, so Repr's coach can call it too.
 */
export interface RunLoad {
  startedAt: number
  distanceM: number
  movingMs: number
  /** 1-10 felt effort, when the runner gave one. */
  rpe?: number | null
}

export type ReadinessState = 'no-history' | 'detrained' | 'steady' | 'building' | 'spike' | 'recover'

export interface Readiness {
  state: ReadinessState
  /** Last 7 days. */
  weekDistanceM: number
  /** Mean of the 4 weeks before that. */
  baselineWeekM: number
  /** week / baseline; null without a baseline. */
  ratio: number | null
  daysSinceLastRun: number | null
}

const DAY = 86_400_000

export function readiness(runs: RunLoad[], now: number): Readiness {
  const past = runs.filter((r) => r.startedAt <= now)
  if (!past.length) return { state: 'no-history', weekDistanceM: 0, baselineWeekM: 0, ratio: null, daysSinceLastRun: null }
  const sum = (from: number, to: number): number => past.filter((r) => r.startedAt > from && r.startedAt <= to).reduce((a, r) => a + r.distanceM, 0)
  const week = sum(now - 7 * DAY, now)
  const baseline = sum(now - 35 * DAY, now - 7 * DAY) / 4
  const last = past.reduce((a, r) => (r.startedAt > a.startedAt ? r : a))
  const sinceDays = (now - last.startedAt) / DAY
  const ratio = baseline > 0 ? week / baseline : null
  let state: ReadinessState
  if (sinceDays <= 1.5 && (last.rpe ?? 0) >= 8) state = 'recover'
  else if (sinceDays > 14) state = 'detrained'
  else if (ratio === null) state = week > 0 ? 'building' : 'detrained'
  else if (ratio > 1.5) state = 'spike'
  else if (ratio > 1.15) state = 'building'
  else if (ratio < 0.5) state = 'detrained'
  else state = 'steady'
  return { state, weekDistanceM: week, baselineWeekM: baseline, ratio, daysSinceLastRun: sinceDays }
}

export interface WeekTotals {
  /** Monday 00:00 of the week, in the zone given by tzOffsetMin. */
  weekStart: number
  distanceM: number
  runs: number
  activeDays: number
}

/** Totals for the Monday-based week containing `now`; tzOffsetMin is minutes east of UTC (device zone). */
export function weekTotals(runs: RunLoad[], now: number, tzOffsetMin = 0): WeekTotals {
  const local = now + tzOffsetMin * 60_000
  const dayIndex = Math.floor(local / DAY)
  const mondayIndex = dayIndex - ((((dayIndex + 3) % 7) + 7) % 7) // 1970-01-01 was a Thursday
  const weekStart = mondayIndex * DAY - tzOffsetMin * 60_000
  const inWeek = runs.filter((r) => r.startedAt >= weekStart && r.startedAt < weekStart + 7 * DAY)
  const days = new Set(inWeek.map((r) => Math.floor((r.startedAt + tzOffsetMin * 60_000) / DAY)))
  return { weekStart, distanceM: inWeek.reduce((a, r) => a + r.distanceM, 0), runs: inWeek.length, activeDays: days.size }
}
