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

/** The week's km as one decimal ("34.8"). */
export function weekKm(soFarM: number, units: Units): string {
  return toUnits(soFarM, units).toFixed(1)
}

export interface PersonalBests {
  efforts: Array<{ distanceM: number; durationMs: number; runId: string; startedAt: number }>
  longest: { runId: string; distanceM: number; startedAt: number } | null
}

export interface RecordCell {
  key: '5k' | '10k' | 'longest'
  /** "5 KM", "10 KM", "LONGEST"; with `· NEW` for a record set in the last 7 days. */
  label: string
  /** null: no such record yet (drawn as a dash, not tappable). */
  figure: RowFigure | null
  runId: string | null
  isNew: boolean
}

/** The records row: 5 km, 10 km and longest. A record set in the last 7 days is `isNew` (Air, `· NEW`). Null until there is any record
 *  (the 1 km best stays on Run detail; a longest run under 1 km is not a record). */
export function recordCells(pb: PersonalBests, now: number, units: Units): RecordCell[] | null {
  const isNew = (at: number) => at <= now && now - at <= 7 * DAY
  const effort = (m: number) => pb.efforts.find((e) => e.distanceM === m)
  const cells: RecordCell[] = []
  for (const [key, m, label] of [['5k', 5000, '5 KM'], ['10k', 10000, '10 KM']] as const) {
    const e = effort(m)
    cells.push({ key, label: e && isNew(e.startedAt) ? `${label} · NEW` : label, figure: e ? { value: fmtClock(e.durationMs) } : null, runId: e?.runId ?? null, isNew: !!e && isNew(e.startedAt) })
  }
  const l = pb.longest && pb.longest.distanceM >= 1000 ? pb.longest : null
  cells.push({
    key: 'longest',
    label: l && isNew(l.startedAt) ? 'LONGEST · NEW' : 'LONGEST',
    figure: l ? { value: fmtDistance(l.distanceM, units), unit: unitsLabel(units) } : null,
    runId: l?.runId ?? null,
    isNew: !!l && isNew(l.startedAt),
  })
  return cells.some((c) => c.figure) ? cells : null
}

/** What the 96 x 64 slot of a row holds: the run's line, or a short stub when there is none to draw (no track, or under 1 km with the privacy zone on). */
export function thumbKind(row: Pick<RunRow, 'hasTrack' | 'distanceM'>, privacyZoneM: number): 'line' | 'stub' {
  return row.hasTrack && !lineHidden(row.distanceM, privacyZoneM) ? 'line' : 'stub'
}
