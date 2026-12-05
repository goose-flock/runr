// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** The choices of the Set a target sheet and the pure parts around them. */
import { fmtPace, METRES_PER_MILE, type Units } from '../../lib/format'
import type { PaceRange, TargetChoice } from './plan'

export type TargetMode = 'time' | 'distance' | 'run_walk'

export const TIME_PRESETS_MIN = [20, 30, 45, 60] as const
export const DISTANCE_PRESETS: Record<Units, readonly number[]> = { km: [3, 5, 8, 10, 15], mi: [2, 3, 5, 6, 10] }
export const RUN_WALK_PRESETS = [
  { runMin: 1, walkMin: 1, reps: 10 },
  { runMin: 2, walkMin: 1, reps: 8 },
  { runMin: 4, walkMin: 1, reps: 6 },
] as const

export const OTHER = 'other'

/** What the sheet is showing: a mode, and per mode either a preset key or 'other' with the typed text. */
export interface Draft {
  mode: TargetMode
  /** Preset key per mode: '30', '8', '2-1-8', or 'other'. */
  choice: Record<TargetMode, string>
  /** Typed numbers for 'other' (text, so a half-typed "1." survives). */
  timeMin: string
  distance: string
  runMin: string
  walkMin: string
  reps: string
}

const num = (s: string): number => Number(s.replace(',', '.').trim())
const pos = (n: number, max: number) => Number.isFinite(n) && n > 0 && n <= max

export const runWalkKey = (p: { runMin: number; walkMin: number; reps: number }) => `${p.runMin}-${p.walkMin}-${p.reps}`
export const runWalkLabel = (runMin: number, walkMin: number, reps: number) => `Run ${runMin} min · walk ${walkMin} min × ${reps}`

export function defaultDraft(units: Units): Draft {
  return {
    mode: 'distance',
    choice: { time: String(TIME_PRESETS_MIN[1]), distance: String(DISTANCE_PRESETS[units][1]), run_walk: runWalkKey(RUN_WALK_PRESETS[1]) },
    timeMin: '',
    distance: '',
    runMin: '',
    walkMin: '',
    reps: '',
  }
}

const trim2 = (n: number) => String(Math.round(n * 100) / 100)

/** The draft that shows a remembered choice (`ui.lastTarget`): a preset when it is one, else 'other' with its numbers filled in. */
export function draftFromChoice(c: TargetChoice, units: Units): Draft {
  const d = defaultDraft(units)
  d.mode = c.kind
  if (c.kind === 'time') {
    const min = c.durationSec / 60
    if ((TIME_PRESETS_MIN as readonly number[]).includes(min)) d.choice.time = String(min)
    else {
      d.choice.time = OTHER
      d.timeMin = trim2(min)
    }
  } else if (c.kind === 'distance') {
    const v = c.distanceM / (units === 'mi' ? METRES_PER_MILE : 1000)
    const hit = DISTANCE_PRESETS[units].find((p) => Math.abs(p - v) < 0.005)
    if (hit !== undefined) d.choice.distance = String(hit)
    else {
      d.choice.distance = OTHER
      d.distance = trim2(v)
    }
  } else {
    const hit = RUN_WALK_PRESETS.find((p) => p.runMin * 60 === c.runSec && p.walkMin * 60 === c.walkSec && p.reps === c.reps)
    if (hit) d.choice.run_walk = runWalkKey(hit)
    else {
      d.choice.run_walk = OTHER
      d.runMin = trim2(c.runSec / 60)
      d.walkMin = trim2(c.walkSec / 60)
      d.reps = String(c.reps)
    }
  }
  return d
}

/** The choice a draft stands for, or null while a typed number is missing or out of range (the slab says nothing until it is valid). */
export function draftToChoice(d: Draft, units: Units): TargetChoice | null {
  const k = d.choice[d.mode]
  if (d.mode === 'time') {
    const min = k === OTHER ? num(d.timeMin) : Number(k)
    return pos(min, 600) ? { kind: 'time', durationSec: Math.round(min * 60) } : null
  }
  if (d.mode === 'distance') {
    const v = k === OTHER ? num(d.distance) : Number(k)
    return pos(v, 100) ? { kind: 'distance', distanceM: Math.round(v * (units === 'mi' ? METRES_PER_MILE : 1000)) } : null
  }
  if (k === OTHER) {
    const run = num(d.runMin)
    const walk = num(d.walkMin)
    const reps = num(d.reps)
    return pos(run, 60) && pos(walk, 60) && Number.isInteger(reps) && pos(reps, 50)
      ? { kind: 'run_walk', reps, runSec: Math.round(run * 60), walkSec: Math.round(walk * 60) }
      : null
  }
  const p = RUN_WALK_PRESETS.find((x) => runWalkKey(x) === k)
  return p ? { kind: 'run_walk', reps: p.reps, runSec: p.runMin * 60, walkSec: p.walkMin * 60 } : null
}

/** "8 km", "30 min", "8 × 2 + 1 min" (run 2, walk 1, eight times): the choice in words, for the slab figure ("Start · 8 km"). */
export function choiceWords(c: TargetChoice, units: Units): string {
  if (c.kind === 'time') return `${Math.round(c.durationSec / 60)} min`
  if (c.kind === 'distance') {
    const v = c.distanceM / (units === 'mi' ? METRES_PER_MILE : 1000)
    return `${Number.isInteger(Math.round(v * 100) / 100) ? Math.round(v * 100) / 100 : trim2(v)} ${units}`
  }
  // the slab figure is short so it keeps its size: "8 × 2 + 1 min" (run, then walk)
  return `${c.reps} × ${trim2(c.runSec / 60)} + ${trim2(c.walkSec / 60)} min`
}

// ── the pace alert ─────────────────────────────────────────────────────────────

const SECONDS_PER_MILE_FACTOR = METRES_PER_MILE / 1000

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Your usual easy pace: the median average pace of your last 10 runs, rounded to 5 s, plus and minus 15 s. Fewer than 3 usable runs: null
 *  (the row is absent unless today's Repr plan brings a range). Pass the paces newest first; only the first 10 count. */
export function usualPaceRange(paces: ReadonlyArray<number | null | undefined>): PaceRange | null {
  const ok = paces.slice(0, 10).filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 120 && p < 1200)
  if (ok.length < 3) return null
  const mid = Math.round(median(ok) / 5) * 5
  return [mid - 15, mid + 15]
}

/** Step one end of the range by `deltaSec` seconds in the runner's unit (5 s per tap, in seconds per km or per mile). The fast end never
 *  passes the slow end. `end` 0 is the fast end, 1 the slow end. */
export function stepPace(range: PaceRange, end: 0 | 1, deltaSec: number, units: Units): PaceRange {
  const f = units === 'mi' ? SECONDS_PER_MILE_FACTOR : 1
  const disp = [Math.round(range[0] * f), Math.round(range[1] * f)]
  disp[end] += deltaSec
  disp[0] = Math.max(120, disp[0])
  if (end === 0) disp[0] = Math.min(disp[0], disp[1] - 5)
  else disp[1] = Math.max(disp[1], disp[0] + 5)
  return [disp[0] / f, disp[1] / f]
}

/** "6:30–7:00" for the 44 px figure (the unit is drawn beside it). */
export function rangeText(range: PaceRange, units: Units): string {
  return `${fmtPace(range[0], units)}–${fmtPace(range[1], units)}`
}
