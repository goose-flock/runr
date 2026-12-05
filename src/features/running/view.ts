// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What Running shows for a snapshot, as one plain object. Pure, so the whole table is unit-tested; RunningScreen.tsx
 * only draws it. Times are formatted in the device zone through `tzOffsetMin`.
 */
import type { RunSnapshot } from '../../run/store'
import { fmtClock, fmtDistance, fmtPace, fmtTimeOfDay, unitsLabel, type Units } from '../../lib/format'
import type { CueMode } from '../../run/cues'
import { planStatusLabel } from '../ready/planTitle'
import type { HeroKind } from './hero'

export type ViewTone = 'ink' | 'ink2' | 'ink3' | 'accent' | 'warn'

export interface SmallFigure {
  label: string
  value: string
  unit?: string
  tone: ViewTone
  /** Tapping it makes it the hero (and runr remembers it); null for pace. */
  promote: HeroKind | null
  /** Drawn in place of the figure, quietly: "Getting pace" while there is no pace yet. */
  hint?: string
}

export type RunningPill = 'lap' | 'skip' | 'mute' | 'unmute' | 'finish' | 'hold_pause' | 'pause'

export type RunningSlabAction = 'pause' | 'resume' | 'location_settings' | 'restart_location' | 'retry'

export interface RunningView {
  status: { dot: 'live' | 'ring' | 'hollow' | 'red'; label: string; tone: ViewTone }
  gpsText: string | null
  heroKind: HeroKind
  heroLabel: string
  heroValue: string
  heroUnit?: string
  heroTone: ViewTone
  /** "Distance has stopped." at 44 px under a hairline (location switched off mid-run). */
  headline: string | null
  progress: { fraction: number; left: string; right: string; tone: ViewTone; rightTone: ViewTone } | null
  eggs: Array<'done' | 'now' | 'planned'> | null
  small: SmallFigure[]
  body: string | null
  bodyTone: ViewTone
  pills: RunningPill[]
  slab: { label: string; figure: string; action: RunningSlabAction; holdMs?: number } | null
}

export interface RunningViewInput {
  snap: RunSnapshot
  units: Units
  cueMode: CueMode
  tzOffsetMin: number
  /** Android back was pressed: the one line "Hold Pause, then Finish run to end it." */
  backHint?: boolean
}

export const HOLD_MS = 600
export const BACK_HINT = 'Hold Pause, then Finish run to end it.'
export const VOICE_LINE_SECONDS = 60

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const ceilClock = (ms: number): string => fmtClock(Math.ceil(Math.max(0, ms) / 1000) * 1000)

/** "8:49" (no AM or PM: the status row has no room and the phone's clock says which). */
export function shortTime(ms: number, tzOffsetMin: number): string {
  return fmtTimeOfDay(ms, tzOffsetMin).replace(/ [AP]M$/, '')
}

function intervalStatus(s: RunSnapshot): string | null {
  const iv = s.plan?.intervals
  const pos = s.interval
  if (!iv || !pos || pos.done) return null
  const runWalk = s.plan?.kind === 'run_walk'
  const word = pos.phase === 'work' ? (runWalk ? 'RUN' : 'HARD') : runWalk ? 'WALK' : 'EASY'
  return runWalk ? `RUN ${pos.rep} OF ${pos.reps} · ${word}` : `REP ${pos.rep} OF ${pos.reps} · ${word}`
}

/** The one line under the figures on an interval plan: "5 × 4:00 hard, 2:00 easy. Next: 2:00 easy jog, then rep 4." */
export function intervalBody(s: RunSnapshot): string | null {
  const iv = s.plan?.intervals
  const pos = s.interval
  if (!iv || !pos || pos.done) return null
  const runWalk = s.plan?.kind === 'run_walk'
  const work = fmtClock(iv.workSec * 1000)
  const rest = fmtClock(iv.restSec * 1000)
  const hard = runWalk ? 'run' : 'hard'
  const easy = runWalk ? 'walk' : 'easy'
  const summary = `${iv.reps} × ${work} ${hard}, ${rest} ${easy}.`
  let next: string
  if (pos.phase === 'work') {
    next = pos.rep >= pos.reps ? 'Next: the end.' : `Next: ${rest} ${runWalk ? 'walk' : 'easy jog'}, then ${runWalk ? 'run' : 'rep'} ${pos.rep + 1}.`
  } else {
    next = `Next: ${runWalk ? 'run' : 'rep'} ${pos.rep + 1}, ${work} ${hard}.`
  }
  return `${summary} ${next}`
}

function eggsFor(s: RunSnapshot): Array<'done' | 'now' | 'planned'> | null {
  const pos = s.interval
  if (!pos || s.hero !== 'rep') return null
  return Array.from({ length: pos.reps }, (_, i) => {
    const rep = i + 1
    const current = pos.phase === 'rest' ? pos.rep + 1 : pos.rep
    if (pos.done || rep < current) return 'done'
    return rep === current ? 'now' : 'planned'
  })
}

export function runningView(input: RunningViewInput): RunningView {
  const { snap, units, cueMode, tzOffsetMin } = input
  const u = unitsLabel(units)
  const plan = snap.plan
  const live = snap.live
  const moving = live?.movingMs ?? 0
  const distanceM = live?.distanceM ?? 0
  const phase = snap.phase

  // ── the service could not start: nothing was recorded ──
  if (phase === 'idle' && snap.error) {
    return {
      status: { dot: 'red', label: "CAN'T START THE RUN", tone: 'warn' },
      gpsText: null,
      heroKind: 'time',
      heroLabel: 'TIME',
      heroValue: '0:00',
      heroTone: 'ink3',
      headline: null,
      progress: null,
      eggs: null,
      small: [],
      body: snap.error,
      bodyTone: 'warn',
      pills: [],
      slab: { label: 'STARTS THE RUN AGAIN', figure: 'Try again', action: 'retry' },
    }
  }

  const paused = phase === 'paused'
  const auto = phase === 'auto_paused'
  const locking = phase === 'locking'
  const running = phase === 'running'
  const timed = snap.timed
  const gps = snap.gps
  const gpsBad = !timed && running && (gps === 'silence' || gps === 'off' || gps === 'stopped')

  // ── status row ──
  let status: RunningView['status']
  if (locking) status = { dot: 'ring', label: 'LOCKING GPS', tone: 'ink' }
  else if (paused) status = { dot: 'hollow', label: 'PAUSED', tone: 'ink2' }
  else if (auto) status = { dot: 'hollow', label: 'AUTO-PAUSED', tone: 'ink2' }
  else if (timed) status = { dot: 'hollow', label: 'TIME ONLY', tone: 'ink' }
  else if (gps === 'off') status = { dot: 'red', label: 'LOCATION IS OFF', tone: 'warn' }
  else if (gps === 'stopped') status = { dot: 'red', label: 'LOCATION STOPPED', tone: 'warn' }
  else if (gps === 'silence') status = { dot: 'hollow', label: 'NO GPS', tone: 'ink' }
  else status = { dot: 'live', label: intervalStatus(snap) ?? planStatusLabel(plan, units), tone: 'accent' }

  // ── right of the status row ──
  let gpsText: string | null = null
  const acc = snap.gpsAccuracyM
  if (timed) gpsText = null
  else if (gps === 'off') gpsText = snap.offSince ? `SINCE ${shortTime(snap.offSince, tzOffsetMin)}` : null
  else if (gps === 'silence') gpsText = snap.lostForMs !== null ? `LOST ${fmtClock(snap.lostForMs)} AGO` : null
  else if (gps === 'stopped') gpsText = null
  else if (acc !== null) gpsText = acc <= 10 ? 'GPS GOOD' : `GPS ±${Math.round(acc)} M`

  // ── hero ──
  const heroKind: HeroKind = locking ? 'time' : snap.hero
  let heroLabel: string
  let heroValue: string
  let heroUnit: string | undefined
  if (heroKind === 'distance') {
    heroLabel = auto ? 'DISTANCE · STOPPED' : 'DISTANCE'
    heroValue = fmtDistance(distanceM, units)
    heroUnit = u
  } else if (heroKind === 'rep' && snap.interval) {
    const runWalk = plan?.kind === 'run_walk'
    heroLabel = snap.interval.phase === 'work' ? (runWalk ? 'RUN ENDS IN' : 'REP ENDS IN') : runWalk ? 'WALK ENDS IN' : 'REST ENDS IN'
    heroValue = ceilClock(snap.interval.remainingMs)
  } else {
    heroLabel = 'TIME'
    heroValue = fmtClock(moving)
  }
  const heroTone: ViewTone = auto ? 'ink3' : paused || locking ? 'ink2' : heroKind === 'rep' ? 'accent' : 'ink'

  // ── progress to the target ──
  let progress: RunningView['progress'] = null
  const barTone: ViewTone = running && !gpsBad && !timed ? 'accent' : 'ink2'
  if (heroKind === 'rep' && snap.interval && plan?.intervals) {
    const len = (snap.interval.phase === 'work' ? plan.intervals.workSec : plan.intervals.restSec) * 1000
    progress = { fraction: clamp01(1 - snap.interval.remainingMs / Math.max(1, len)), left: '0', right: '', tone: 'accent', rightTone: 'ink' }
  } else if (!timed && plan?.distanceM && gps !== 'off') {
    const left = Math.max(0, plan.distanceM - distanceM)
    const live_ = gps === 'ok' || gps === 'locking'
    progress = {
      fraction: clamp01(distanceM / plan.distanceM),
      left: '0',
      right: live_ ? `${fmtDistance(left, units)} ${u} TO GO` : `${fmtDistance(plan.distanceM, units).replace(/\.00$/, '')} ${u}`,
      tone: barTone,
      rightTone: live_ ? 'ink' : 'ink3',
    }
  } else if (plan?.durationSec) {
    const leftMs = Math.max(0, plan.durationSec * 1000 - moving)
    const min = Math.ceil(leftMs / 60_000)
    progress = {
      fraction: clamp01(moving / (plan.durationSec * 1000)),
      left: '0',
      right: leftMs < 60_000 ? `${Math.ceil(leftMs / 1000)} S TO GO` : `${min} MIN TO GO`,
      tone: barTone,
      rightTone: 'ink',
    }
  }
  if (gps === 'off' && !timed) progress = null
  const headline = gps === 'off' && !timed && running ? 'Distance has stopped.' : null

  // ── the two small figures ──
  const dim: ViewTone = auto || gpsBad ? 'ink3' : paused ? 'ink2' : 'ink'
  const timeFig: SmallFigure = { label: 'TIME', value: fmtClock(moving), tone: dim, promote: 'time' }
  const distLabel = timed ? 'DISTANCE · NOT MEASURED' : gps === 'silence' ? 'DISTANCE · PAUSED' : 'DISTANCE'
  const distFig: SmallFigure = {
    label: distLabel,
    value: timed ? '–' : fmtDistance(distanceM, units),
    unit: timed ? undefined : u,
    tone: timed || gpsBad ? 'ink3' : dim,
    promote: timed ? null : 'distance',
  }
  const pace = live?.currentPaceSecPerKm ?? null
  const paceFig: SmallFigure = { label: 'PACE', value: fmtPace(pace, units), unit: `/${u}`, tone: auto || gpsBad ? 'ink3' : dim, promote: null }
  // Running with GPS and no pace yet (the first minute, or faster than a pace can be read): say so instead of an empty dash.
  if (running && !timed && !gpsBad && pace === null) paceFig.hint = 'Getting pace'
  const totalFig: SmallFigure = { label: 'TOTAL', value: fmtClock(moving), tone: dim, promote: 'time' }
  let small: SmallFigure[]
  if (timed) small = [distFig]
  else if (heroKind === 'distance') small = [timeFig, paceFig]
  else if (heroKind === 'rep') small = [paceFig, totalFig]
  else small = [distFig, paceFig]

  // ── the one line of body copy ──
  const voiceOff = cueMode === 'off' || snap.muted
  let body: string | null = null
  let bodyTone: ViewTone = 'ink2'
  if (input.backHint) {
    body = BACK_HINT
    bodyTone = 'ink'
  } else if (locking) body = 'Waiting for GPS. The run starts when it locks.'
  else if (auto) {
    body = 'You stopped. Runr starts the clock again when you move.'
    bodyTone = 'ink'
  } else if (paused) body = 'The clock is stopped.'
  else if (timed) body = 'Time only. Distance is not measured.'
  else if (gps === 'off') body = 'The clock keeps going. Turn location back on to carry on.'
  else if (gps === 'stopped') {
    body = 'Location stopped delivering.'
    bodyTone = 'ink'
  } else if (gps === 'silence') body = 'Distance waits for GPS. The clock keeps running. When GPS is back, Runr fills in the gap and marks it on the run.'
  else if (snap.vehiclePrompt) {
    body = 'Moving like a vehicle.'
    bodyTone = 'ink'
  } else if (snap.interval && !snap.interval.done) body = intervalBody(snap)
  else if (moving < VOICE_LINE_SECONDS * 1000) body = voiceOff ? 'Voice is off. Screen off is fine, Runr keeps recording.' : 'Voice is on. Screen off is fine, Runr keeps recording.'

  // ── pills ──
  const pills: RunningPill[] = []
  if (locking || auto || paused) pills.push('finish')
  else if (running) {
    if (gps === 'off' || gps === 'stopped') pills.push('hold_pause')
    else if (snap.vehiclePrompt) pills.push('pause')
    else {
      // Skip rep belongs to interval and run/walk plans while they last; Lap everywhere else. No Lap without a measured distance.
      const structured = !!(plan?.intervals && snap.interval && !snap.interval.done)
      if (!timed && gps !== 'silence') pills.push(structured ? 'skip' : 'lap')
      if (!timed && cueMode !== 'off') pills.push(snap.muted ? 'unmute' : 'mute')
    }
  }

  // ── the slab ──
  let slab: RunningView['slab'] = null
  if (paused) slab = { label: 'STARTS THE CLOCK AGAIN', figure: 'Resume', action: 'resume' }
  else if (auto || locking) slab = null
  else if (running && gps === 'off' && !timed) slab = { label: 'OPENS LOCATION SETTINGS', figure: 'Turn on location', action: 'location_settings' }
  else if (running && gps === 'stopped' && !timed) slab = { label: 'RESTARTS LOCATION UPDATES', figure: 'Restart location', action: 'restart_location' }
  else if (running) slab = { label: 'HOLD TO STOP THE CLOCK', figure: 'Pause', action: 'pause', holdMs: HOLD_MS }

  return { status, gpsText, heroKind, heroLabel, heroValue, heroUnit, heroTone, headline, progress, eggs: eggsFor(snap), small, body, bodyTone, pills, slab }
}

/**
 * The hold fires Pause at 600 ms and the same slab becomes the one-tap Resume while the finger is still down. The release of that touch must not press the new slab.
 * Track whether a touch is down when the slab changes; until that touch has ended, presses are dropped. `touchEnded` is called after the release has been delivered
 * (a 0 ms timeout), so a screen reader's click, which has no touch, is never blocked later.
 */
export class SlabTouchGuard {
  private down = false
  private swallow = false
  touchStart(): void {
    this.down = true
    this.swallow = false
  }
  /** Call after the release has been dispatched to the slab. */
  touchEnded(): void {
    this.down = false
    this.swallow = false
  }
  /** The slab became another one (or appeared). */
  slabChanged(): void {
    if (this.down) this.swallow = true
  }
  allowPress(): boolean {
    return !this.swallow
  }
}
