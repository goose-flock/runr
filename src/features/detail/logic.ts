// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure parts of Run detail: the fact rows, the splits, the sentence about them, the Repr row. */
import { classifyTerrain, type BestEffort, type SplitQuality } from '../../engine/analysis'
import type { RunSummary } from '../../engine/summary'
import type { Lap, Split, TrackPoint } from '../../engine/types'
import { fmtClock, fmtDistance, fmtPace, METRES_PER_MILE, NO_PACE, toUnits, unitsLabel, type Units } from '../../lib/format'
import type { RunSource } from '../../data/repo/run'
import type { ShoeUsage } from '../../data/repo/shoe'

const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// ── GPS, energy, climb, terrain, shoe, source ───────────────────────────────────

/** The distance on the track when `at` happened (the last point at or before it), in the runner's unit. */
function distanceAt(track: readonly TrackPoint[], at: number): number {
  let d = 0
  for (const p of track) {
    if (p.timestamp > at) break
    d = p.distanceM
  }
  return d
}

const gapWhere = (km: number): string => (km < 1 ? km.toFixed(1) : String(Math.round(km)))

/** "Clean", "Good, one gap filled (0:38 at km 9)", "3 auto-pauses, 1:56 paused". Only for a run recorded by runr; null for anything else. */
export function gpsLine(summary: RunSummary, track: readonly TrackPoint[], source: RunSource, units: Units): string | null {
  if (source !== 'recorded' || summary.quality.acceptedFixes === 0) return null
  const parts: string[] = []
  const gaps = summary.quality.gaps
  if (gaps.length) {
    const shown = gaps.slice(0, 3).map((g) => `${fmtClock(g.endedAt - g.startedAt)} at ${unitsLabel(units).toLowerCase()} ${gapWhere(toUnits(distanceAt(track, g.startedAt), units))}`)
    const more = gaps.length > 3 ? `, and ${gaps.length - 3} more` : ''
    parts.push(`Good, ${gaps.length === 1 ? 'one gap' : `${gaps.length} gaps`} filled (${shown.join(', ')}${more})`)
  }
  const n = summary.quality.autoPauses
  if (n > 0) parts.push(`${n} auto-${n === 1 ? 'pause' : 'pauses'}${summary.pausedMs > 0 ? `, ${fmtClock(summary.pausedMs)} paused` : ''}`)
  return parts.length ? parts.join(' · ') : 'Clean'
}

/** "About 1,150 kcal, estimated" (to the nearest 10), with the default weight said. Null without an estimate. */
export function energyLine(summary: RunSummary): string | null {
  if (summary.caloriesKcal === null || summary.caloriesKcal === undefined) return null
  const kcal = Math.round(summary.caloriesKcal / 10) * 10
  return `About ${thousands(kcal)} kcal, estimated${summary.calorieUsedDefaultWeight ? ` (${summary.calorieWeightKg} kg default)` : ''}`
}

/** "+212 m · −208 m · low 41 m · high 118 m"; null when the run has no elevation at all or climbed nothing (a flat run says so in Terrain: "+0 m · −0 m" is noise). */
export function climbLine(summary: RunSummary): string | null {
  const { elevationGainM: up, elevationLossM: down, minAltitudeM: lo, maxAltitudeM: hi } = summary
  if (!up && !down && lo === null) return null
  if (Math.round(up) === 0 && Math.round(down) === 0) return null
  const parts = [`+${Math.round(up)} m`, `−${Math.round(down)} m`]
  if (lo !== null && hi !== null) parts.push(`low ${Math.round(lo)} m`, `high ${Math.round(hi)} m`)
  return parts.join(' · ')
}

export function terrainWord(summary: RunSummary): string | null {
  if (summary.minAltitudeM === null) return null
  const t = classifyTerrain(summary.elevationGainM, summary.distanceM)
  return t === null ? null : t === 'flat' ? 'Flat' : t === 'rolling' ? 'Rolling' : 'Hilly'
}

/** "Nimbus 26 · 412 km on them". */
export function shoeLine(shoe: Pick<ShoeUsage, 'name' | 'distanceM'> | null, units: Units): string {
  if (!shoe) return 'None'
  return `${shoe.name} · ${thousands(toUnits(shoe.distanceM, units))} ${units} on them`
}

export function sourceLine(source: RunSource): string | null {
  if (source === 'gpx' || source === 'tcx' || source === 'fit') return `Imported from a ${source.toUpperCase()} file`
  if (source === 'manual') return 'Entered by hand'
  if (source === 'timed') return 'Recorded without GPS'
  return null
}

// ── Repr ──────────────────────────────────────────────────────────────────────

export type ReprRow =
  | { kind: 'sent' }
  /** Reported and waiting: Repr is not installed, or not reachable yet. */
  | { kind: 'waiting'; canSend: true }
  /** Never reported (imports, hand entries, reporting off): a tap sets it pending. */
  | { kind: 'send'; canSend: true }

/** What the REPR row says. Null when there is nothing to report (no distance or no time: a time-only run). */
export function reprRow(run: { reportState: 'none' | 'pending' | 'sent'; distanceM: number; movingMs: number }): ReprRow | null {
  if (run.reportState === 'sent') return { kind: 'sent' }
  if (!(run.distanceM > 0) || !(run.movingMs > 0)) return null
  return run.reportState === 'pending' ? { kind: 'waiting', canSend: true } : { kind: 'send', canSend: true }
}

// ── splits, laps, best efforts ──────────────────────────────────────────────────

export interface SplitRow {
  /** "1", "2"... or the length of the trailing partial split ("0.12"). */
  label: string
  /** The pace figure, "6:50". */
  pace: string
  /** Bar length 0..1 (a longer bar is a faster split). */
  bar: number
  fastest: boolean
  partial: boolean
}

export interface SplitsModel {
  rows: SplitRow[]
  /** The unit the splits were cut in: kilometres or miles (what the run was recorded with). */
  unit: Units
  /** "FASTEST · KM 16 · 6:38"; null with fewer than 2 full splits. */
  fastest: string | null
}

/** The splits as bar rows. A split's pace is shown per the unit it was cut in, so "km 16" always means the 16th kilometre. */
export function splitsModel(splits: readonly Split[], splitDistanceM: number): SplitsModel {
  const unit: Units = splitDistanceM > 1500 ? 'mi' : 'km'
  const full = splits.filter((s) => !s.partial && s.paceSecPerKm !== null)
  // The bars are scaled over every row with a pace, the partial last split included, so a faster row is always a longer bar.
  const speeds = splits.filter((s) => s.paceSecPerKm !== null && s.paceSecPerKm > 0).map((s) => 1 / (s.paceSecPerKm as number))
  const lo = Math.min(...speeds)
  const hi = Math.max(...speeds)
  const bar = (pace: number | null): number => {
    if (pace === null || pace <= 0 || !speeds.length) return 0.5
    if (hi - lo < 1e-9) return 0.8
    return Math.max(0.4, Math.min(1, 0.4 + (0.6 * (1 / pace - lo)) / (hi - lo)))
  }
  const fastestSplit = full.length >= 2 ? full.reduce((a, s) => ((s.paceSecPerKm as number) < (a.paceSecPerKm as number) ? s : a)) : null
  const rows = splits.map((s): SplitRow => ({
    label: s.partial ? `${(s.distanceM / (unit === 'mi' ? METRES_PER_MILE : 1000)).toFixed(2)} ${unit}` : String(s.index),
    pace: fmtPace(s.paceSecPerKm, unit),
    bar: bar(s.paceSecPerKm),
    fastest: fastestSplit !== null && s === fastestSplit,
    partial: s.partial,
  }))
  return {
    rows,
    unit,
    fastest: fastestSplit ? `Fastest · ${unitsLabel(unit)} ${fastestSplit.index} · ${fmtPace(fastestSplit.paceSecPerKm, unit)}` : null,
  }
}

/** One sentence from `splitQuality`: "Negative split: the second half was 12 s/km faster." Null for a run too short to say. */
export function splitSentence(q: SplitQuality, units: Units): string | null {
  if (q.trend === 'single-block' || q.deltaSecPerKm === null) return null
  const f = units === 'mi' ? METRES_PER_MILE / 1000 : 1
  const n = Math.round(Math.abs(q.deltaSecPerKm) * f)
  const per = `s/${units}`
  if (q.trend === 'negative') return `Negative split: the second half was ${n} ${per} faster.`
  if (q.trend === 'positive') return `Positive split: the second half was ${n} ${per} slower.`
  return 'Even pacing: both halves within 8 s/km.'.replace('8 s/km', units === 'mi' ? '13 s/mi' : '8 s/km')
}

export interface LapRow {
  label: string
  value: string
}

/** "Lap 2" and "0.40 km · 1:32 · 3:50 /km". */
export function lapRows(laps: readonly Lap[], units: Units): LapRow[] {
  return laps.map((l) => ({
    label: `Lap ${l.index}`,
    value: [
      `${fmtDistance(l.lapDistanceM, units)} ${units}`,
      fmtClock(l.lapDurationMs),
      l.lapPaceSecPerKm === null ? null : `${fmtPace(l.lapPaceSecPerKm, units)} /${units}`,
    ]
      .filter(Boolean)
      .join(' · '),
  }))
}

const EFFORT_LABELS: Array<[number, string]> = [
  [1000, '1 KM'],
  [1609.344, '1 MI'],
  [3000, '3 KM'],
  [5000, '5 KM'],
  [10000, '10 KM'],
  [21097.5, 'HALF'],
  [42195, 'MARATHON'],
]

export interface EffortRow {
  label: string
  value: string
}

/** The best efforts inside this run, shortest first ("5 KM" "27:11"). */
export function effortRows(efforts: readonly BestEffort[]): EffortRow[] {
  return [...efforts]
    .sort((a, b) => a.distanceM - b.distanceM)
    .map((e) => ({ label: EFFORT_LABELS.find(([m]) => Math.abs(m - e.distanceM) < 1)?.[1] ?? `${(e.distanceM / 1000).toFixed(1)} KM`, value: fmtClock(e.durationMs) }))
}

/** A file name for GPX export: "2026-11-22-long-run.gpx". */
export function exportFileName(name: string, startedAt: number, tzOffsetMin: number): string {
  const d = new Date(startedAt + tzOffsetMin * 60_000)
  const p = (n: number) => String(n).padStart(2, '0')
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'run'
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}-${slug}.gpx`
}

export { NO_PACE }
