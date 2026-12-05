// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** What Finish says, as pure functions: the record line, the NEXT TIME sentences, the split rows, the distance typed for a time-only run. */
import type { Feel } from '../../data/repo/run'
import type { Split } from '../../engine/types'
import { fmtClock, fmtDay, fmtDistance, fmtPace, METRES_PER_MILE, type Units } from '../../lib/format'

export interface Bests {
  efforts: Array<{ distanceM: number; durationMs: number; runId: string; startedAt: number }>
  longest: { runId: string; distanceM: number; startedAt: number } | null
}

/** "15 Nov". */
export function fmtDayMonth(ms: number, tzOffsetMin: number): string {
  const [, d, mon] = fmtDay(ms, tzOffsetMin).split(' ')
  return `${d} ${mon.charAt(0)}${mon.slice(1).toLowerCase()}`
}

/** The most notable record this run set: longest run, then 10 km, 5 km, 1 km. `before` is every other run's bests (without this one), `after`
 *  includes it. A first run has nothing to beat, so it sets no record. Null when there is none. */
export function pickRecord(before: Bests, after: Bests, runId: string, units: Units, tzOffsetMin: number): string | null {
  const L = after.longest
  if (L && L.runId === runId && before.longest && L.distanceM > before.longest.distanceM) {
    return `Longest run. Beats ${fmtDistance(before.longest.distanceM, units)} ${units} (${fmtDayMonth(before.longest.startedAt, tzOffsetMin)}).`
  }
  for (const d of [10_000, 5_000, 1_000]) {
    const a = after.efforts.find((e) => e.distanceM === d)
    const b = before.efforts.find((e) => e.distanceM === d)
    if (a && a.runId === runId && b && a.durationMs < b.durationMs) return `Fastest ${d / 1000} km yet. ${fmtClock(a.durationMs)}.`
  }
  return null
}

export interface NextTimeLine {
  text: string
  tone: 'ink' | 'ink2' | 'ink3'
  size: 'body' | 'secondary' | 'small'
}

export const PROFESSIONAL_LINE = "If it still hurts when you aren't running, see a professional."
export const NOT_MEDICAL_LINE = 'Runr is a running log, not medical advice.'

/** The NEXT TIME block by feel. runr is speaking, so ink and never flock orange. `reporting` is true only while the run can still be
 *  sent to Repr by the "Send to Repr" button (the setting is on, it has a distance and a moving time, it is not sent yet). Done hands pending runs to flock-link,
 *  which delivers only when Repr is installed and accepts this Runr build, so the lines still never promise it: they point at the button. When false only
 *  the pain lines show, else nothing. */
export function nextTimeLines(feel: Feel | null | undefined, reporting: boolean): NextTimeLine[] {
  if (feel === 'pain') {
    const first = reporting ? "Sorry that hurt. Send it to Repr and its coach holds next week's running instead of adding to it." : 'Sorry that hurt.'
    return [
      { text: first, tone: 'ink', size: 'body' },
      { text: PROFESSIONAL_LINE, tone: 'ink2', size: 'body' },
      { text: NOT_MEDICAL_LINE, tone: 'ink3', size: 'small' },
    ]
  }
  if (!reporting) return []
  if (feel === 'too_hard') return [{ text: "Too hard: send it to Repr and its coach holds next week's running instead of adding to it.", tone: 'ink', size: 'body' }]
  if (feel === 'too_easy' || feel === 'right') return [{ text: "Send it to Repr and its coach gets this run and how it felt.", tone: 'ink', size: 'body' }]
  return [{ text: 'Send this run to Repr with the button below.', tone: 'ink', size: 'body' }]
}

export interface SplitRow {
  label: string
  pace: string
  /** 0.35 to 1: a longer bar is a faster split. */
  bar: number
  fastest: boolean
  partial: boolean
}

/** One row per split: the label, the pace, a bar where longer means faster, the fastest marked. The partial last split shows its distance. */
export function splitRows(splits: Split[], units: Units): SplitRow[] {
  const word = units === 'mi' ? 'MI' : 'KM'
  const full = splits.filter((s) => !s.partial && s.paceSecPerKm)
  const paces = splits.map((s) => s.paceSecPerKm).filter((p): p is number => !!p && p > 0)
  const fastest = paces.length ? Math.min(...paces) : 0
  const slowest = paces.length ? Math.max(...paces) : 0
  const fastestFull = full.length >= 2 ? Math.min(...full.map((s) => s.paceSecPerKm as number)) : 0
  return splits.map((s) => {
    // Scaled between the slowest (0.35) and the fastest (1) row, so any faster row is visibly longer; all equal is full length.
    const bar = !s.paceSecPerKm ? 0.35 : slowest - fastest < 1 ? 1 : 0.35 + (0.65 * (slowest - s.paceSecPerKm)) / (slowest - fastest)
    const unit = units === 'mi' ? METRES_PER_MILE : 1000
    return {
      label: s.partial ? `${word} ${s.index} · ${(s.distanceM / unit).toFixed(2)} ${units}` : `${word} ${s.index}`,
      pace: fmtPace(s.paceSecPerKm, units),
      bar: Math.min(1, Math.max(0.35, bar)),
      fastest: !s.partial && fastestFull > 0 && s.paceSecPerKm === fastestFull,
      partial: s.partial,
    }
  })
}

/** The distance a runner types for a time-only run: "5", "5.2", "5,2" in the runner's unit; metres, or null when it makes no sense (zero, negative,
 *  300 or more, not a number). */
export function parseDistance(text: string, units: Units): number | null {
  const v = Number(text.trim().replace(',', '.'))
  if (!Number.isFinite(v) || v <= 0) return null
  const m = units === 'mi' ? v * METRES_PER_MILE : v * 1000
  return m < 300_000 ? Math.round(m) : null
}
