// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlan } from '@goose/flock-events'
import type { Settings } from '../data/repo/settings'
import { advancePaceAlert, INITIAL_PACE_ALERT, type PaceAlertState } from '../engine/paceAlert'
import type { LiveStats } from '../engine/recorder'
import { METRES_PER_MILE, type Units } from '../lib/format'
import { intervalPosition } from './intervals'
import { spokenClock, spokenDistance, spokenDuration, spokenMetres, spokenNumber, spokenPace } from './spoken'

/** What runr says while running. */
export type CueMode = Settings['cueMode']

export type CueKind =
  | 'start'
  | 'split'
  | 'time5'
  | 'halfway'
  | 'one_to_go'
  | 'plan_done'
  | 'lap'
  | 'pause'
  | 'resume'
  | 'gps_lost'
  | 'gps_back'
  | 'pace'
  | 'interval'
  | 'intervals_done'

export interface Cue {
  kind: CueKind
  /** The words, numbers already spelled out by spoken.ts. */
  text: string
}

/** What has already been said this run (so a cue fires once). Plain data, saved with the checkpoint so a resume stays quiet. */
export interface CueState {
  /** The start line was spoken. */
  started: boolean
  announcedSplits: number
  announcedFiveMinutes: number
  halfwayDone: boolean
  oneToGoDone: boolean
  planDone: boolean
  lastPaceCueAt: number | null
  lastIntervalIndex: number | null
  /** "GPS lost" was said and "GPS back" is owed. */
  gpsLost: boolean
  /** The pace alert's own sustain state (engine/paceAlert.ts). */
  pace: PaceAlertState
}

export const INITIAL_CUE_STATE: CueState = {
  started: false,
  announcedSplits: 0,
  announcedFiveMinutes: 0,
  halfwayDone: false,
  oneToGoDone: false,
  planDone: false,
  lastPaceCueAt: null,
  lastIntervalIndex: null,
  gpsLost: false,
  pace: INITIAL_PACE_ALERT,
}

export interface CueOptions {
  units: Units
  /** The clock now (the fix time inside a batch, the wall clock in a tick). */
  now: number
  /** Time skipped by Skip rep, ms (the interval clock is moving time + this). */
  skipMs?: number
  /** Speak pace alerts (setting `cuePaceAlerts`, default true). */
  paceAlerts?: boolean
  /** Setting `paceAlertTolerance`, fraction of the target pace (default 0.1). */
  paceTolerance?: number
}

export const GPS_LOST_AFTER_MS = 15_000
export const GPS_BACK_WITHIN_MS = 5_000
export const PACE_CUE_SPACING_MS = 60_000
export const MIN_ONE_TO_GO_M = 3_000

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const unitM = (units: Units): number => (units === 'mi' ? METRES_PER_MILE : 1000)

// ── the words, shared by `cues` and `voiceScript` so the screen can never disagree with the speaker ─────────────

const hasIntervals = (plan: RunPlan | null): plan is RunPlan & { intervals: NonNullable<RunPlan['intervals']> } => !!plan?.intervals && plan.intervals.reps > 0
const isRunWalk = (plan: RunPlan | null): boolean => plan?.kind === 'run_walk'

/** "five kilometres" / "thirty minutes" / null for a plan with neither. Distance wins over duration, as in the plan title. */
function amount(plan: RunPlan | null, units: Units): string | null {
  if (plan?.distanceM) return spokenDistance(plan.distanceM, units)
  if (plan?.durationSec) return spokenDuration(plan.durationSec)
  return null
}

/** The line after the lock: by kind. */
export function startLine(plan: RunPlan | null, units: Units): string {
  if (!plan) return 'GPS locked. Go.'
  const a = amount(plan, units)
  if (hasIntervals(plan)) {
    const iv = plan.intervals
    if (isRunWalk(plan)) return `Run ${spokenDuration(iv.workSec)}, walk ${spokenDuration(iv.restSec)}, ${spokenNumber(iv.reps)} times. Run: go.`
    return `${cap(spokenNumber(iv.reps))} times ${spokenDuration(iv.workSec)} hard, ${spokenDuration(iv.restSec)} easy. Rep one: go.`
  }
  switch (plan.kind) {
    case 'easy':
      return `Easy ${a ?? 'run'}. Settle in. If you can't talk, slow down.`
    case 'long':
      return `Long run${a ? `, ${a}` : ''}. Start slower than you think.`
    case 'tempo':
      return `Tempo${a ? `, ${a}` : ''}. Comfortably hard: a few words at a time.`
    case 'recovery':
      return 'Recovery run. Keep it very easy.'
    default:
      return a ? `${cap(a)}. Go.` : 'GPS locked. Go.'
  }
}

export function splitLine(distanceM: number, movingSec: number, avgPaceSecPerKm: number | null, units: Units, oneToGo = false): string {
  const pace = avgPaceSecPerKm ? ` Pace ${spokenPace(avgPaceSecPerKm, units)}.` : ''
  return `${cap(spokenDistance(distanceM, units))} in ${spokenClock(movingSec)}.${pace}${oneToGo ? ' One to go.' : ''}`
}

export function timeLine(movingSec: number, distanceM: number, currentPaceSecPerKm: number | null, units: Units): string {
  const pace = currentPaceSecPerKm ? ` Pace ${spokenPace(currentPaceSecPerKm, units)}.` : ''
  return `${cap(spokenDuration(movingSec))}. ${cap(spokenDistance(distanceM, units))}.${pace}`
}

export const HALFWAY_LINE = 'Halfway. Hold this pace.'
export const ONE_TO_GO_LINE = 'One to go.'
export const GPS_LOST_LINE = 'GPS lost. The clock is still running.'
export const GPS_BACK_LINE = 'GPS back.'
export const PAUSED_LINE = 'Paused.'
export const GOING_AGAIN_LINE = 'Going again.'

const KIND_DONE: Partial<Record<NonNullable<RunPlan['kind']>, string>> = { easy: 'Easy run', long: 'Long run', recovery: 'Recovery run', tempo: 'Tempo run' }

/** The plan reached. Distance: the split line, then the kind; time: "Thirty minutes. That's the plan done." */
export function planDoneLine(plan: RunPlan, movingSec: number, avgPaceSecPerKm: number | null, units: Units): string {
  if (plan.distanceM) {
    const kind = plan.kind ? KIND_DONE[plan.kind] : undefined
    return `${splitLine(plan.distanceM, movingSec, avgPaceSecPerKm, units)} ${kind ? `${kind} done.` : "That's the target done."} Walk it out.`
  }
  return `${cap(spokenDuration(plan.durationSec ?? movingSec))}. That's the plan done.`
}

export function lapLine(index: number, lapDistanceM: number, lapDurationMs: number, units: Units): string {
  const dist = lapDistanceM < 1000 ? spokenMetres(lapDistanceM) : spokenDistance(lapDistanceM, units)
  return `Lap ${spokenNumber(index)}. ${cap(dist)} in ${spokenClock(Math.round(lapDurationMs / 1000))}.`
}

export function paceLine(direction: 'fast' | 'slow', range: [number, number], units: Units): string {
  return `A bit ${direction}. Aim for ${spokenPace(range[0], units)} to ${spokenPace(range[1], units)}.`
}

/** What is said at the start of a segment (a rep or a rest). */
export function segmentLine(plan: RunPlan & { intervals: NonNullable<RunPlan['intervals']> }, pos: { rep: number; reps: number; phase: 'work' | 'rest'; done: boolean }): string {
  const iv = plan.intervals
  const rw = isRunWalk(plan)
  if (pos.done) return rw ? 'Run and walk done. Walk it out.' : 'Intervals done.'
  if (pos.phase === 'rest') return `${rw ? 'Walk' : 'Easy'} for ${spokenDuration(iv.restSec)}.`
  const hard = rw ? 'Run' : 'Hard'
  if (pos.rep === pos.reps) return `Last one. ${hard} for ${spokenDuration(iv.workSec)}.`
  return `Rep ${spokenNumber(pos.rep)} of ${spokenNumber(pos.reps)}. ${hard} for ${spokenDuration(iv.workSec)}.`
}

// ── cues ─────────────────────────────────────────────────────────────────────────────────────────────────────

function allowed(kind: CueKind, mode: CueMode): boolean {
  if (mode === 'off') return false
  if (kind === 'split') return mode === 'km'
  if (kind === 'time5') return mode === 'time5'
  if (kind === 'lap') return mode === 'km' || mode === 'time5'
  return true
}

/** The cues between two live read-outs. Pure; `mode` 'off' says nothing, 'alerts' only the start line, halfway, one to go, plan done, pace
 *  alerts, interval and run/walk boundaries, GPS lost and back, pause and resume. `state` advances in every mode, so a cue never fires late
 *  because the mode was quiet. A plan with intervals gets no split or five-minute lines: the reps are the structure. */
export function cues(
  prev: LiveStats | null,
  next: LiveStats,
  plan: RunPlan | null,
  mode: CueMode,
  state: CueState,
  opts: CueOptions,
): { cues: Cue[]; state: CueState } {
  const units = opts.units
  const out: Cue[] = []
  let s: CueState = state
  const running = next.phase === 'running' && next.paused === null
  const movingSec = Math.round(next.movingMs / 1000)
  const structured = hasIntervals(plan)

  // Start: the lock just completed.
  if (!s.started && next.phase !== 'idle' && next.phase !== 'locking' && next.phase !== 'finished') {
    s = { ...s, started: true }
    out.push({ kind: 'start', text: startLine(plan, units) })
  }

  // Pause and resume.
  if (prev && prev.phase !== 'locking' && prev.paused !== next.paused && next.phase !== 'finished') {
    if (next.paused !== null && prev.paused === null) out.push({ kind: 'pause', text: PAUSED_LINE })
    else if (next.paused === null && prev.paused !== null) out.push({ kind: 'resume', text: GOING_AGAIN_LINE })
    if (next.paused !== null) s = { ...s, gpsLost: false }
  }

  // GPS lost and back (judged on the clock, not on a batch: when GPS is lost no batch arrives).
  if (running && next.lastFix) {
    const age = opts.now - next.lastFix.timestamp
    if (!s.gpsLost && age > GPS_LOST_AFTER_MS) {
      s = { ...s, gpsLost: true }
      out.push({ kind: 'gps_lost', text: GPS_LOST_LINE })
    } else if (s.gpsLost && age < GPS_BACK_WITHIN_MS) {
      s = { ...s, gpsLost: false }
      out.push({ kind: 'gps_back', text: GPS_BACK_LINE })
    }
  }

  if (running) {
    // Intervals and run/walk boundaries.
    if (structured) {
      const pos = intervalPosition(next.movingMs, plan.intervals, opts.skipMs ?? 0)
      if (s.lastIntervalIndex === null) s = { ...s, lastIntervalIndex: pos.segment }
      else if (pos.segment > s.lastIntervalIndex) {
        s = { ...s, lastIntervalIndex: pos.segment, planDone: pos.done ? true : s.planDone }
        out.push({ kind: pos.done ? 'intervals_done' : 'interval', text: segmentLine(plan, pos) })
      }
    }

    // Splits, five-minute lines, halfway, one to go, plan done.
    const distTarget = !structured && plan?.distanceM ? plan.distanceM : null
    const timeTarget = !structured && !distTarget && plan?.durationSec ? plan.durationSec : null
    let split: Cue | null = null
    let oneToGoNow = false
    // Halfway and plan-done lines come after a split line spoken in the same moment.
    const tail: Cue[] = []

    if (!structured) {
      const k = next.completedSplits
      if (k > s.announcedSplits) {
        s = { ...s, announcedSplits: k }
        split = { kind: 'split', text: splitLine(k * unitM(units), movingSec, next.averagePaceSecPerKm, units) }
      }
      const five = Math.floor(next.movingMs / 300_000)
      if (five > s.announcedFiveMinutes) {
        s = { ...s, announcedFiveMinutes: five }
        out.push({ kind: 'time5', text: timeLine(five * 300, next.distanceM, next.currentPaceSecPerKm, units) })
      }
    }

    if (distTarget !== null) {
      if (!s.oneToGoDone && distTarget >= MIN_ONE_TO_GO_M && next.distanceM >= distTarget - unitM(units) && next.distanceM < distTarget) {
        s = { ...s, oneToGoDone: true }
        oneToGoNow = true
      }
      if (!s.halfwayDone && next.distanceM >= distTarget / 2) {
        s = { ...s, halfwayDone: true }
        if (next.distanceM < distTarget) tail.push({ kind: 'halfway', text: HALFWAY_LINE })
      }
      if (!s.planDone && next.distanceM >= distTarget) {
        s = { ...s, planDone: true }
        split = null
        tail.push({ kind: 'plan_done', text: planDoneLine(plan as RunPlan, movingSec, next.averagePaceSecPerKm, units) })
      }
    } else if (timeTarget !== null) {
      if (!s.halfwayDone && next.movingMs >= timeTarget * 500) {
        s = { ...s, halfwayDone: true }
        if (next.movingMs < timeTarget * 1000) tail.push({ kind: 'halfway', text: HALFWAY_LINE })
      }
      if (!s.planDone && next.movingMs >= timeTarget * 1000) {
        s = { ...s, planDone: true }
        tail.push({ kind: 'plan_done', text: planDoneLine(plan as RunPlan, movingSec, next.averagePaceSecPerKm, units) })
      }
    }

    if (split) {
      if (oneToGoNow && mode === 'km') {
        split = { ...split, text: `${split.text} ${ONE_TO_GO_LINE}` }
        oneToGoNow = false
      }
      out.push(split)
    }
    if (oneToGoNow) out.push({ kind: 'one_to_go', text: ONE_TO_GO_LINE })
    out.push(...tail)

    // Pace alert: the middle of the planned range, never tighter than the setting, sustained, at most once a minute.
    const range = plan?.paceRangeSecPerKm
    if (opts.paceAlerts !== false && range) {
      const mid = (range[0] + range[1]) / 2
      const tolerance = Math.max(opts.paceTolerance ?? 0.1, (range[1] - range[0]) / 2 / mid)
      const r = advancePaceAlert(s.pace, opts.now, next.currentPaceSecPerKm, mid, { tolerance })
      s = { ...s, pace: r.state }
      if (r.announce && (s.lastPaceCueAt === null || opts.now - s.lastPaceCueAt >= PACE_CUE_SPACING_MS)) {
        s = { ...s, lastPaceCueAt: opts.now }
        out.push({ kind: 'pace', text: paceLine(r.announce, range, units) })
      }
    }
  }

  return { cues: out.filter((c) => allowed(c.kind, mode)), state: s }
}

// ── the written script ───────────────────────────────────────────────────────────────────────────────────────

export interface ScriptLine {
  /** The moment, in expanded caps: "START", "EACH KM", "HALFWAY", "GPS LOST". */
  at: string
  /** The quoted line, in the runner's units. */
  text: string
  /** The `GPS LOST` row's label is drawn in red. */
  warn?: boolean
}

/** A runner at about 6:46 per km, so the sample lines read like a real run: cumulative seconds at each kilometre. */
const SAMPLE_CUM_SEC: Record<number, number> = { 1: 412, 2: 818, 3: 1224, 4: 1628, 5: 2030 }
const SAMPLE_PACE_SEC_KM = 406

function sampleSec(k: number, units: Units): number {
  const km = (k * unitM(units)) / 1000
  const base = SAMPLE_CUM_SEC[Math.round(km)]
  if (Number.isInteger(km) && base !== undefined) return base
  if (km > 5) return Math.round(2030 + (km - 5) * SAMPLE_PACE_SEC_KM)
  return Math.round(km * (km <= 1 ? 412 : 407))
}

const trim1 = (v: number): string => String(Math.round(v * 10) / 10)

/** What runr will say for this plan, written out, for the "What runr says" screen (src/app/voice.tsx) and "Hear a sample".
 *  Generated from the same wording as `cues` so the screen can never disagree with what is spoken. */
export function voiceScript(plan: RunPlan | null, units: Units, mode: CueMode): ScriptLine[] {
  if (mode === 'off') return []
  const rows: ScriptLine[] = [{ at: 'START', text: startLine(plan, units) }]
  const u = units === 'mi' ? 'MI' : 'KM'
  const U = unitM(units)
  const samplePace = (k: number): number => sampleSec(k, units) / ((k * U) / 1000)

  if (hasIntervals(plan)) {
    const iv = plan.intervals
    const midRep = Math.min(2, iv.reps)
    if (iv.restSec > 0) rows.push({ at: 'EACH REST', text: segmentLine(plan, { rep: 1, reps: iv.reps, phase: 'rest', done: false }) })
    if (iv.reps >= 2) rows.push({ at: `REP ${midRep}`, text: segmentLine(plan, { rep: midRep, reps: iv.reps, phase: 'work', done: false }) })
    if (iv.reps >= 3 || (iv.reps === 2 && midRep !== iv.reps)) rows.push({ at: 'LAST REP', text: segmentLine(plan, { rep: iv.reps, reps: iv.reps, phase: 'work', done: false }) })
    rows.push({ at: 'DONE', text: segmentLine(plan, { rep: iv.reps, reps: iv.reps, phase: 'work', done: true }) })
  } else {
    const D = plan?.distanceM ?? null
    const T = !D && plan?.durationSec ? plan.durationSec : null
    if (mode === 'km') {
      // Rows in the order they happen: the first two kilometres, halfway, the kilometre before the end, the end.
      const ks = new Set<number>()
      const lastWhole = D ? Math.ceil(D / U) - 1 : 2
      for (const k of [1, 2]) if (k <= lastWhole) ks.add(k)
      const oneToGoK = D && D >= MIN_ONE_TO_GO_M ? Math.round((D - U) / U) : null
      if (oneToGoK && oneToGoK >= 1) ks.add(oneToGoK)
      type Row = { pos: number; row: ScriptLine }
      const timeline: Row[] = []
      for (const k of ks) {
        timeline.push({
          pos: k * U,
          row: { at: `${k} ${u}`, text: splitLine(k * U, sampleSec(k, units), samplePace(k), units, k === oneToGoK) },
        })
      }
      if (D) timeline.push({ pos: D / 2, row: { at: `${trim1(D / U / 2)} ${u}`, text: HALFWAY_LINE } })
      timeline.sort((a, b) => a.pos - b.pos)
      rows.push(...timeline.map((t) => t.row))
    } else if (mode === 'time5') {
      for (const n of [1, 2]) {
        const sec = n * 300
        const dist = (sec / SAMPLE_PACE_SEC_KM) * 1000
        rows.push({ at: `${n * 5} MIN`, text: timeLine(sec, dist, SAMPLE_PACE_SEC_KM, units) })
      }
      if (T) rows.push({ at: `${trim1(T / 120)} MIN`, text: HALFWAY_LINE })
    } else if (D) {
      rows.push({ at: `${trim1(D / U / 2)} ${u}`, text: HALFWAY_LINE })
      if (D >= MIN_ONE_TO_GO_M) rows.push({ at: `${trim1((D - U) / U)} ${u}`, text: ONE_TO_GO_LINE })
    } else if (T) {
      rows.push({ at: `${trim1(T / 120)} MIN`, text: HALFWAY_LINE })
    }
    if (D && plan) rows.push({ at: `${trim1(D / U)} ${u}`, text: planDoneLine(plan, Math.round((D / 1000) * SAMPLE_PACE_SEC_KM), SAMPLE_PACE_SEC_KM, units) })
    else if (T && plan) rows.push({ at: `${trim1(T / 60)} MIN`, text: planDoneLine(plan, T, null, units) })
  }

  const range = plan?.paceRangeSecPerKm
  if (range) rows.push({ at: 'TOO FAST', text: paceLine('fast', range, units) })
  rows.push({ at: 'GPS LOST', text: GPS_LOST_LINE, warn: true })
  return rows
}
