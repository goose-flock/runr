// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure parts of the Runs screen: row labels, source tags, the records row. */
import { defaultRunName } from '../../engine/naming'
import { fmtClock, fmtDay, fmtDistance, fmtPace, paceUnitLabel, toUnits, unitsLabel, type Units } from '../../lib/format'
import type { RunRow, RunSource } from '../../data/repo/run'
import { lineHidden } from '../route/privacy'

const DAY = 86_400_000

/** What a run that did not come from the recorder is called in its row. */
export const SOURCE_TAGS: Partial<Record<RunSource, string>> = { gpx: 'GPX', tcx: 'TCX', fit: 'FIT', manual: 'BY HAND', timed: 'TIME ONLY' }

export function sourceTag(source: RunSource): string | null {
  return SOURCE_TAGS[source] ?? null
}

/** "SUN 22 NOV · LONG RUN", with a source tag after it for an import, a hand entry or a time-only run. */
export function rowLabel(row: Pick<RunRow, 'startedAt' | 'name' | 'source'>, tzOffsetMin: number): string {
  const name = row.name?.trim() || defaultRunName(row.startedAt, tzOffsetMin)
  const tag = sourceTag(row.source)
  return [fmtDay(row.startedAt, tzOffsetMin), name, tag].filter(Boolean).join(' · ')
}

export interface RowFigure {
  value: string
  unit?: string
}

/** The two 28 px figures of a row: distance and pace; a time-only run shows its time. */
export function rowFigures(row: Pick<RunRow, 'source' | 'distanceM' | 'movingMs' | 'avgPaceSecPerKm'>, units: Units): RowFigure[] {
  if (row.source === 'timed' && !(row.distanceM > 0)) return [{ value: fmtClock(row.movingMs) }]
  return [
    { value: fmtDistance(row.distanceM, units), unit: unitsLabel(units) },
    { value: fmtPace(row.avgPaceSecPerKm ?? null, units), unit: paceUnitLabel(units) },
  ]
}

/** The week's total as the egg figures write it: two decimals under 10 ("3.25"), one decimal from 10 ("34.8"). */
export function weekKm(soFarM: number, units: Units): string {
  const v = toUnits(soFarM, units)
  return v < 10 ? v.toFixed(2) : v.toFixed(1)
}

export interface PersonalBests {
  efforts: Array<{ distanceM: number; durationMs: number; runId: string; startedAt: number }>
  longest: { runId: string; distanceM: number; startedAt: number } | null
}

export interface RecordCell {
  key: '1k' | '1mi' | '5k' | '10k' | 'longest'
  /** "1 KM", "1 MI", "5 KM", "10 KM", "LONGEST"; with `· NEW` for a record set in the last 7 days. */
  label: string
  figure: RowFigure
  runId: string
  isNew: boolean
}

const RECORD_EFFORTS = [
  ['1k', 1000, '1 KM'],
  ['1mi', 1609.344, '1 MI'],
  ['5k', 5000, '5 KM'],
  ['10k', 10000, '10 KM'],
] as const

/** The records row: fastest 1 km, 1 mile, 5 km and 10 km (from each run's best efforts) and the longest run. Only records that exist are listed, so
 *  there are no dashes. A record set in the last 7 days is `isNew` (`· NEW`). Null until there is any record (a longest run under 1 km is not one). */
export function recordCells(pb: PersonalBests, now: number, units: Units): RecordCell[] | null {
  const isNew = (at: number) => at <= now && now - at <= 7 * DAY
  const cells: RecordCell[] = []
  for (const [key, m, label] of RECORD_EFFORTS) {
    const e = pb.efforts.find((x) => Math.abs(x.distanceM - m) < 1)
    if (!e) continue
    const fresh = isNew(e.startedAt)
    cells.push({ key, label: fresh ? `${label} · NEW` : label, figure: { value: fmtClock(e.durationMs) }, runId: e.runId, isNew: fresh })
  }
  const l = pb.longest && pb.longest.distanceM >= 1000 ? pb.longest : null
  if (l) {
    const fresh = isNew(l.startedAt)
    cells.push({ key: 'longest', label: fresh ? 'LONGEST · NEW' : 'LONGEST', figure: { value: fmtDistance(l.distanceM, units), unit: unitsLabel(units) }, runId: l.runId, isNew: fresh })
  }
  return cells.length ? cells : null
}

/** What the 96 x 64 slot of a row holds: the run's line, or a short stub when there is none to draw (no track, or under 1 km with the privacy zone on). */
export function thumbKind(row: Pick<RunRow, 'hasTrack' | 'distanceM'>, privacyZoneM: number): 'line' | 'stub' {
  return row.hasTrack && !lineHidden(row.distanceM, privacyZoneM) ? 'line' : 'stub'
}
