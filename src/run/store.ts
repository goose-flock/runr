// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The single writer. Holds the `RecorderState`, `RecordingMeta`, cue, mute, interval-skip and alert state in
 * module memory; every change runs through one promise chain (`enqueue`), so a batch from the OS task, a tap on the card and a press on the
 * screen can never interleave. Screens read it with `useRun()` (src/run/controller.ts); the OS task reaches it through the batch registry
 * (src/run/batch.ts), so a headless start needs no screen. Fix times always come from the fix, never `Date.now()`: a batch that arrives 8 s
 * late changes nothing about moving time. The wall clock is used for user actions and for the 1 s watch (silence, cues on the clock, the card).
 *
 * Imports only pure modules and `ports` (src/run/ports.ts): vitest drives the whole pipeline with fakes.
 */
import { accents } from '@goose/tokens'
import type { RunPlan } from '@goose/flock-events'
import type { Repos } from '../data/repo'
import { consumePlan } from '../flock/inboxCore'
import type { RecordingMeta } from '../data/repo/recording'
import { createRecorder, liveStats, movingMsAt, reduce, type LiveStats, type RecorderEvent, type RecorderState } from '../engine/recorder'
import type { Sample } from '../engine/types'
import { summarize, type FinishedRun } from '../engine/summary'
import { advanceVehicle, INITIAL_VEHICLE, type VehicleState } from '../engine/vehicle'
import { canPromote, heroFor, heroKey, type HeroKind } from '../features/running/hero'
import { planRunName, planStatusLabel } from '../features/ready/planTitle'
import { fmtDistance, fmtPace, type Units } from '../lib/format'
import { setBatchHandler } from './batch'
import type { CardAction } from './card'
import { checkpointDue, checkpointSaved, INITIAL_CHECKPOINT, type CheckpointReason, type CheckpointState } from './checkpoint'
import { cues, INITIAL_CUE_STATE, lapLine, type CueMode, type CueState } from './cues'
import { intervalPosition, type IntervalPosition } from './intervals'
import { ports } from './ports'
import { toSamples, type LocationLike } from './samples'
import { isTimedPaused, pauseTimed, resumeTimed, startTimed, timedMovingMs, type TimedRun } from './timed'

export type RunPhase = 'idle' | 'locking' | 'running' | 'paused' | 'auto_paused' | 'finishing'

/** What the GPS is doing: 'ok' fixes arrive; 'locking' before the first lock; 'silence' no fixes while moving (tunnel); 'off' the phone's location
 *  switch is off; 'stopped' services on but no delivery for 60 s; 'none' a time-only run. */
export type GpsState = 'ok' | 'locking' | 'silence' | 'off' | 'stopped' | 'none'

/** Everything a screen draws, one immutable object per change. */
export interface RunSnapshot {
  phase: RunPhase
  /** A time-only run (no GPS at all). */
  timed: boolean
  /** Null while idle. */
  live: LiveStats | null
  plan: RunPlan | null
  programDayId: string | null
  gps: GpsState
  /** Horizontal accuracy of the last fix, metres. */
  gpsAccuracyM: number | null
  /** Ms since the last good fix while `gps` is 'silence'. */
  lostForMs: number | null
  /** Epoch ms location went off, while `gps` is 'off'. */
  offSince: number | null
  /** The 168 px figure right now (`heroFor`), already including the GPS override. */
  hero: HeroKind
  /** Null without an interval or run/walk plan. */
  interval: IntervalPosition | null
  /** Mute voice, this run only. */
  muted: boolean
  /** "Moving like a vehicle." */
  vehiclePrompt: boolean
  /** The service could not start, or another failure worth a red line; null normally. */
  error: string | null
  startedAt: number | null
}

export const IDLE_SNAPSHOT: RunSnapshot = {
  phase: 'idle',
  timed: false,
  live: null,
  plan: null,
  programDayId: null,
  gps: 'none',
  gpsAccuracyM: null,
  lostForMs: null,
  offSince: null,
  hero: 'distance',
  interval: null,
  muted: false,
  vehiclePrompt: false,
  error: null,
  startedAt: null,
}

/** The settings a run reads once at its start (changing them mid-run changes nothing until the next run). */
export interface RunConfig {
  units: Units
  cueMode: CueMode
  cuePaceAlerts: boolean
  paceTolerance: number
  weightKg: number | null
  reportToRepr: boolean
  reportToNibbl: boolean
  autoPause: boolean
  splitDistanceM: number
  /** `dev.cpuWakeLock`, default on. */
  cpuWake: boolean
}

const DEFAULT_CONFIG: RunConfig = {
  units: 'km',
  cueMode: 'km',
  cuePaceAlerts: true,
  paceTolerance: 0.1,
  weightKg: null,
  reportToRepr: true,
  reportToNibbl: true,
  autoPause: true,
  splitDistanceM: 1000,
  cpuWake: true,
}

export interface StartInput {
  plan: RunPlan | null
  programDayId?: string
}

/** What `attach` found. */
export type AttachOutcome =
  | { kind: 'none' }
  | { kind: 'live' }
  | { kind: 'interrupted'; timed: boolean; distanceM: number; movingMs: number; savedAt: number }

/** The pipeline's clock for the watch (1 s). */
export const TICK_MS = 1000
export const SILENCE_AFTER_MS = 15_000
export const STOPPED_AFTER_MS = 60_000
/** A first fix further than this from the wall clock means the location clock is skewed. */
export const CLOCK_SKEW_MS = 30_000
export const CARD_TEXT_EVERY_MS = 5_000
const SERVICES_CHECK_EVERY_MS = 3_000
const MILES = 1609.344

type TimelineItem = { at: number; ev: RecorderEvent; lapCue?: boolean }

const KV_TIMED = 'run.timed'

interface TimedSaved {
  timed: TimedRun
  meta: RecordingMeta
}

class RunCore {
  private repoOverride: Repos | null = null
  private rec: RecorderState | null = null
  private timed: TimedRun | null = null
  private meta: RecordingMeta = {}
  private cfg: RunConfig = DEFAULT_CONFIG
  private cue: CueState = INITIAL_CUE_STATE
  private skipMs = 0
  /** Wall clock minus fix clock, learnt from the run's first batch; null until then. Fixes are shifted by it (CLOCK_SKEW_MS). */
  private clockOffsetMs: number | null = null
  private muted = false
  private vehicle: VehicleState = INITIAL_VEHICLE
  private vehiclePrompt = false
  private prevLive: LiveStats | null = null
  private checkpoint: CheckpointState = INITIAL_CHECKPOINT
  private gps: GpsState = 'none'
  private offSince: number | null = null
  private error: string | null = null
  private lastStart: StartInput | null = null
  private remembered: HeroKind | null = null
  private resumedAt: number | null = null
  private lastCardKey = ''
  private lastCardAt = 0
  private lastServicesCheck = 0
  private stopTimer: (() => void) | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private snapshot: RunSnapshot = IDLE_SNAPSHOT
  private listeners = new Set<() => void>()

  // ── plumbing ────────────────────────────────────────────────────────────────────────────────────────────

  /** The one place every change goes through: one at a time, in the order asked. A failure in one change does not poison the next. */
  private enqueue<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.chain.then(fn)
    this.chain = run.catch(() => undefined)
    return run
  }

  private async repos(): Promise<Repos> {
    return this.repoOverride ?? (await ports.getRepos())
  }

  private get active(): boolean {
    return this.rec !== null || this.timed !== null
  }

  getSnapshot = (): RunSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Test and layout hook: forget everything in memory (the database is untouched). */
  reset(): void {
    this.stopWatch()
    this.rec = null
    this.timed = null
    this.meta = {}
    this.cfg = DEFAULT_CONFIG
    this.cue = INITIAL_CUE_STATE
    this.skipMs = 0
    this.clockOffsetMs = null
    this.muted = false
    this.vehicle = INITIAL_VEHICLE
    this.vehiclePrompt = false
    this.prevLive = null
    this.checkpoint = INITIAL_CHECKPOINT
    this.gps = 'none'
    this.offSince = null
    this.error = null
    this.lastStart = null
    this.remembered = null
    this.resumedAt = null
    this.lastCardKey = ''
    this.lastCardAt = 0
    this.lastServicesCheck = 0
    this.repoOverride = null
    this.chain = Promise.resolve()
    this.setSnapshot(IDLE_SNAPSHOT)
  }

  private setSnapshot(next: RunSnapshot): void {
    this.snapshot = next
    for (const l of [...this.listeners]) l()
  }

  private publish(now: number = ports.now()): void {
    this.setSnapshot(this.view(now))
  }

  /** The snapshot as of `now`: what a ticking screen draws between events. Pure over the store's state. */
  view = (now: number): RunSnapshot => {
    const plan = this.meta.plan ?? null
    if (!this.rec && !this.timed) return this.error ? { ...IDLE_SNAPSHOT, error: this.error, plan: this.lastStart?.plan ?? null } : IDLE_SNAPSHOT
    const live = this.liveAt(now)
    const isTimed = this.timed !== null
    const interval = plan?.intervals && plan.intervals.reps > 0 && live ? intervalPosition(live.movingMs, plan.intervals, this.skipMs) : null
    const gps: GpsState = isTimed ? 'none' : this.gps
    const heroGps = gps === 'none' ? 'ok' : gps
    let hero = heroFor({ plan, timed: isTimed, gps: heroGps, remembered: this.remembered })
    if (hero === 'rep' && interval?.done) hero = 'time'
    const lastFix = this.rec?.lastFix ?? null
    const lastAt = this.rec ? (this.rec.lastSampleAt ?? this.rec.startedAt) : null
    return {
      phase: this.phase(live),
      timed: isTimed,
      live,
      plan,
      programDayId: this.meta.programDayId ?? null,
      gps,
      gpsAccuracyM: lastFix?.accuracy ?? null,
      lostForMs: gps === 'silence' && lastAt !== null ? Math.max(0, now - Math.max(lastAt, this.resumedAt ?? 0)) : null,
      offSince: gps === 'off' ? this.offSince : null,
      hero,
      interval,
      muted: this.muted,
      vehiclePrompt: this.vehiclePrompt,
      error: this.error,
      startedAt: this.rec?.startedAt ?? this.timed?.startedAt ?? null,
    }
  }

  private phase(live: LiveStats | null): RunPhase {
    if (this.timed) return isTimedPaused(this.timed) ? 'paused' : 'running'
    if (!this.rec || !live) return 'idle'
    if (this.rec.phase === 'locking') return 'locking'
    if (this.rec.phase === 'finished') return 'finishing'
    if (this.rec.pause) return this.rec.pause.kind === 'auto' ? 'auto_paused' : 'paused'
    return 'running'
  }

  private liveAt(now: number): LiveStats | null {
    if (this.rec) return liveStats(this.rec, now)
    if (this.timed) {
      const paused = isTimedPaused(this.timed)
      const movingMs = timedMovingMs(this.timed, now)
      return {
        phase: paused ? 'paused' : 'running',
        paused: paused ? 'manual' : null,
        distanceM: 0,
        movingMs,
        elapsedMs: Math.max(0, now - this.timed.startedAt),
        currentPaceSecPerKm: null,
        averagePaceSecPerKm: null,
        lastFix: null,
        acceptedFixes: 0,
        rejectedFixes: 0,
        rejectionCounts: { 'low-accuracy': 0, 'impossible-speed': 0, duplicate: 0, stale: 0 },
        completedSplits: 0,
        lapCount: 0,
        elevationGainM: 0,
        elevationLossM: 0,
      }
    }
    return null
  }

  // ── config and persistence ─────────────────────────────────────────────────────────────────────────────

  private async loadConfig(repos: Repos): Promise<void> {
    const s = await repos.settings.all()
    const cpuWake = await repos.local.get<boolean>('dev.cpuWakeLock', true)
    this.cfg = {
      units: s.units,
      cueMode: s.cueMode,
      cuePaceAlerts: s.cuePaceAlerts,
      paceTolerance: s.paceAlertTolerance,
      weightKg: s.weightKg,
      reportToRepr: s.reportToRepr,
      reportToNibbl: s.reportToNibbl,
      autoPause: s.autoPause,
      splitDistanceM: s.units === 'mi' ? MILES : 1000,
      cpuWake,
    }
  }

  private freshRunState(plan: RunPlan | null): void {
    this.cue = INITIAL_CUE_STATE
    this.skipMs = 0
    this.clockOffsetMs = null
    this.muted = false
    this.vehicle = INITIAL_VEHICLE
    this.vehiclePrompt = false
    this.prevLive = null
    this.checkpoint = INITIAL_CHECKPOINT
    this.gps = 'locking'
    this.offSince = null
    this.error = null
    this.resumedAt = null
    this.lastCardKey = ''
    this.lastCardAt = 0
    void plan
  }

  private metaWithExtras(): RecordingMeta {
    return { ...this.meta, extra: { skipMs: this.skipMs, muted: this.muted, cue: this.cue, clockOffsetMs: this.clockOffsetMs } }
  }

  private async save(reason: CheckpointReason): Promise<void> {
    const now = ports.now()
    if (!checkpointDue(this.checkpoint, reason, now)) return
    const repos = await this.repos()
    if (this.rec) await repos.recording.save(this.rec, this.metaWithExtras())
    else if (this.timed) await repos.local.set(KV_TIMED, { timed: this.timed, meta: this.metaWithExtras() } satisfies TimedSaved)
    this.checkpoint = checkpointSaved(this.checkpoint, now)
  }

  private restoreExtras(meta: RecordingMeta): void {
    const x = meta.extra
    if (!x) return
    this.skipMs = x.skipMs ?? 0
    this.clockOffsetMs = x.clockOffsetMs === undefined ? 0 : x.clockOffsetMs
    this.muted = x.muted ?? false
    const cue = x.cue as Partial<CueState> | undefined
    if (cue && typeof cue === 'object') this.cue = { ...INITIAL_CUE_STATE, ...cue }
  }

  // ── the watch ──────────────────────────────────────────────────────────────────────────────────────────

  private startWatch(): void {
    this.stopWatch()
    this.stopTimer = ports.every(() => void this.tick(), TICK_MS)
  }

  private stopWatch(): void {
    this.stopTimer?.()
    this.stopTimer = null
  }

  /** The 1 s watch: card taps, GPS silence, the cues that depend on the clock (intervals, time targets), the card text. Public for tests. */
  tick(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.active) return
      const now = ports.now()
      await this.applyCardActions(now)
      await this.watchGps(now)
      if (!this.active) return
      this.evaluate(now)
      this.pushCard(now, false)
      this.publish(now)
    })
  }

  private async watchGps(now: number): Promise<void> {
    const rec = this.rec
    if (!rec) return
    if (rec.phase === 'locking') {
      this.gps = 'locking'
      return
    }
    if (rec.pause) {
      if (this.gps !== 'ok') this.gps = 'ok'
      return
    }
    const lastAt = Math.max(rec.lastSampleAt ?? rec.startedAt ?? now, this.resumedAt ?? 0)
    const age = now - lastAt
    if (age < SILENCE_AFTER_MS) {
      this.gps = 'ok'
      this.offSince = null
      return
    }
    if (this.gps === 'ok' || this.gps === 'locking') this.gps = 'silence'
    // Is the phone's location switch off? Ask every few seconds while no fixes arrive.
    if (now - this.lastServicesCheck >= SERVICES_CHECK_EVERY_MS) {
      this.lastServicesCheck = now
      let enabled = true
      try {
        enabled = await ports.servicesEnabled()
      } catch {
        enabled = true
      }
      if (!enabled) {
        if (this.gps !== 'off') this.offSince = lastAt
        this.gps = 'off'
        return
      }
      if (this.gps === 'off') this.gps = 'silence'
    }
    if (this.gps !== 'off' && age >= STOPPED_AFTER_MS) this.gps = 'stopped'
  }

  // ── applying events ────────────────────────────────────────────────────────────────────────────────────

  /** Run the cues and the interval laps for the state as of `at`, and remember it as the previous read-out. */
  private evaluate(at: number): void {
    if (!this.rec) return
    let live = liveStats(this.rec, at)
    const plan = this.meta.plan ?? null
    const iv = plan?.intervals && plan.intervals.reps > 0 ? plan.intervals : null
    // Every interval boundary is a lap, booked at the moment it is noticed.
    if (iv && live.phase === 'running' && live.paused === null && this.cue.lastIntervalIndex !== null) {
      const pos = intervalPosition(live.movingMs, iv, this.skipMs)
      if (pos.segment > this.cue.lastIntervalIndex) {
        this.rec = reduce(this.rec, { type: 'lap', at })
        live = liveStats(this.rec, at)
      }
    }
    const r = cues(this.prevLive, live, plan, this.cfg.cueMode, this.cue, {
      units: this.cfg.units,
      now: at,
      skipMs: this.skipMs,
      paceAlerts: this.cfg.cuePaceAlerts,
      paceTolerance: this.cfg.paceTolerance,
    })
    this.cue = r.state
    this.prevLive = live
    for (const c of r.cues) this.speak(c.text)
  }

  private speak(text: string): void {
    if (this.muted) return
    try {
      ports.say(text)
    } catch {
      /* a cue failure never touches recording */
    }
  }

  /** Apply events in time order: each one is reduced, then the cues are judged at its time. */
  private applyTimeline(items: TimelineItem[]): void {
    for (const item of items) {
      if (!this.rec) return
      const before = this.rec
      this.rec = reduce(this.rec, item.ev)
      if (item.ev.type === 'sample') {
        const v = advanceVehicle(this.vehicle, item.ev.sample.speed, item.ev.sample.timestamp)
        this.vehicle = v.state
        this.vehiclePrompt = v.prompt
        this.gps = 'ok'
        this.offSince = null
        this.resumedAt = null
      }
      if (item.ev.type === 'lap' && item.lapCue && !this.metaHasIntervals()) {
        const lap = this.rec.laps[this.rec.laps.length - 1]
        if (lap && this.rec !== before && (this.cfg.cueMode === 'km' || this.cfg.cueMode === 'time5')) this.speak(lapLine(lap.index, lap.lapDistanceM, lap.lapDurationMs, this.cfg.units))
      }
      this.evaluate(item.at)
    }
  }

  private metaHasIntervals(): boolean {
    return !!this.meta.plan?.intervals
  }

  // ── the card ───────────────────────────────────────────────────────────────────────────────────────────

  private cardText(live: LiveStats): string {
    const units = this.cfg.units
    return `${fmtDistance(live.distanceM, units)} ${units} · ${fmtPace(live.currentPaceSecPerKm, units)} /${units}`
  }

  private pushCard(now: number, force: boolean): void {
    const live = this.liveAt(now)
    if (!live) return
    const phase = this.phase(live)
    const state = phase === 'paused' ? 'paused' : phase === 'auto_paused' ? 'auto' : 'running'
    const key = `${state}`
    if (!force && key === this.lastCardKey && now - this.lastCardAt < CARD_TEXT_EVERY_MS) return
    this.lastCardKey = key
    this.lastCardAt = now
    try {
      ports.card.update({
        state,
        movingBaseAt: now - live.movingMs,
        // The card draws these as they are, so the unit travels with the number.
        distance: `${fmtDistance(live.distanceM, this.cfg.units)} ${this.cfg.units}`,
        pace: `${fmtPace(live.currentPaceSecPerKm, this.cfg.units)} /${this.cfg.units}`,
        text: this.cardText(live),
      })
    } catch {
      /* a card that fails never blocks recording */
    }
  }

  private showCard(now: number): void {
    const plan = this.meta.plan ?? null
    try {
      ports.card.show({
        startedAt: this.rec?.startedAt ?? this.timed?.startedAt ?? now,
        pausedMs: this.rec?.pausedMs ?? 0,
        title: plan ? planRunName(plan, now, ports.tzOffsetMin()) : 'Run',
        planLine: plan ? planStatusLabel(plan, this.cfg.units) : null,
        text: this.timed ? 'Time only' : 'Locking GPS',
      })
      ports.card.setCpuAwake(this.timed ? false : this.cfg.cpuWake)
    } catch {
      /* ignore */
    }
    this.lastCardKey = ''
    this.pushCard(now, true)
  }

  /** Taps on the card since the last drain, applied with the time of the tap, merged in time order. */
  private async applyCardActions(now: number): Promise<void> {
    let actions: CardAction[] = []
    try {
      actions = ports.card.drainActions()
    } catch {
      actions = []
    }
    if (!actions.length) return
    const sorted = [...actions].sort((a, b) => a.at - b.at)
    if (this.timed) {
      for (const a of sorted) this.timedAction(a.type, a.at)
      await this.save('pause')
      return
    }
    if (!this.rec) return
    this.applyTimeline(sorted.map((a) => ({ at: a.at, ev: { type: a.type, at: a.at } as RecorderEvent, lapCue: a.type === 'lap' })))
    await this.save('pause')
    void now
  }

  private timedAction(type: 'pause' | 'resume' | 'lap', at: number): void {
    if (!this.timed) return
    if (type === 'pause') this.timed = pauseTimed(this.timed, at)
    else if (type === 'resume') this.timed = resumeTimed(this.timed, at)
  }

  // ── batches from the OS ────────────────────────────────────────────────────────────────────────────────

  /** One batch from the OS (or a fake source): sort, merge with the card's taps by time, reduce, cues, card, checkpoint. */
  ingest = (batch: readonly LocationLike[]): Promise<void> =>
    this.enqueue(async () => {
      if (!this.rec) {
        // A headless start: the OS delivered a batch to a process that knows nothing. The checkpoint says whether a run is live.
        if (!(await this.hydrateFromCheckpoint())) return
      }
      const samples = this.rebase(toSamples(batch))
      let actions: CardAction[] = []
      try {
        actions = ports.card.drainActions()
      } catch {
        actions = []
      }
      const items: TimelineItem[] = [
        ...samples.map((sample) => ({ at: sample.timestamp, ev: { type: 'sample', sample } as RecorderEvent })),
        // At the same instant a fix comes first: the runner pressed Pause after the position was read.
        ...actions.map((a) => ({ at: a.at, ev: { type: a.type, at: a.at } as RecorderEvent, lapCue: a.type === 'lap' })),
      ].sort((a, b) => a.at - b.at)
      if (!items.length) return
      this.applyTimeline(items)
      await this.save(actions.length ? 'pause' : 'batch')
      const now = ports.now()
      this.pushCard(now, false)
      this.publish(now)
    })

  /** A phone whose location clock disagrees with its wall clock (an emulator, a bad GPS week rollover) stamps fixes minutes or days away from
   *  `ports.now()`. Everything else (taps, the 1 s watch, finishedAt) is on the wall clock, so moving time would be max(0, now - startedAt) = 0 for the
   *  whole run. The first batch of a run tells the offset; when it is over CLOCK_SKEW_MS every fix is shifted by it. A batch is normally seconds old. */
  private rebase(samples: Sample[]): Sample[] {
    if (!samples.length) return samples
    if (this.clockOffsetMs === null) {
      const delta = ports.now() - samples[samples.length - 1].timestamp
      this.clockOffsetMs = Math.abs(delta) > CLOCK_SKEW_MS ? delta : 0
    }
    const off = this.clockOffsetMs
    return off === 0 ? samples : samples.map((s) => ({ ...s, timestamp: s.timestamp + off }))
  }

  private async hydrateFromCheckpoint(): Promise<boolean> {
    const repos = await this.repos()
    const saved = await repos.recording.load()
    if (!saved || (saved.state.phase !== 'running' && saved.state.phase !== 'paused' && saved.state.phase !== 'locking')) return false
    await this.loadConfig(repos)
    this.rec = saved.state
    this.meta = saved.meta
    this.freshRunState(saved.meta.plan ?? null)
    this.restoreExtras(saved.meta)
    this.gps = saved.state.phase === 'locking' ? 'locking' : 'ok'
    this.remembered = await repos.local.get<HeroKind | null>(`ui.hero.${heroKey(saved.meta.plan ?? null)}`, null)
    this.prevLive = liveStats(saved.state, ports.now())
    this.startWatch()
    return true
  }

  // ── user actions ───────────────────────────────────────────────────────────────────────────────────────

  start(input: StartInput): Promise<void> {
    return this.enqueue(async () => {
      if (this.active) return
      const repos = await this.repos()
      await this.loadConfig(repos)
      this.lastStart = input
      const now = ports.now()
      const shoe = await repos.shoes.defaultShoe()
      this.meta = { plan: input.plan ?? undefined, programDayId: input.programDayId, shoeId: shoe?.id }
      this.freshRunState(input.plan)
      this.remembered = await repos.local.get<HeroKind | null>(`ui.hero.${heroKey(input.plan)}`, null)
      this.rec = reduce(createRecorder({ splitDistanceM: this.cfg.splitDistanceM, autoPause: this.cfg.autoPause }), { type: 'start', at: now })
      await repos.recording.save(this.rec, this.metaWithExtras())
      this.checkpoint = checkpointSaved(INITIAL_CHECKPOINT, now)
      try {
        await ports.source.start({ title: 'Runr', body: 'Recording', color: accents.runr })
      } catch (e) {
        // Nothing was recorded: drop the checkpoint and say why.
        this.rec = null
        this.meta = {}
        await repos.recording.clear()
        this.error = e instanceof Error ? e.message : String(e)
        this.gps = 'none'
        this.publish(now)
        return
      }
      this.showCard(now)
      this.startWatch()
      this.publish(now)
    })
  }

  startTimed(input: StartInput): Promise<void> {
    return this.enqueue(async () => {
      if (this.active) return
      const repos = await this.repos()
      await this.loadConfig(repos)
      this.lastStart = input
      const now = ports.now()
      const shoe = await repos.shoes.defaultShoe()
      this.meta = { plan: input.plan ?? undefined, programDayId: input.programDayId, shoeId: shoe?.id }
      this.freshRunState(input.plan)
      this.gps = 'none'
      this.remembered = null
      this.timed = startTimed(now)
      await repos.local.set(KV_TIMED, { timed: this.timed, meta: this.metaWithExtras() } satisfies TimedSaved)
      this.checkpoint = checkpointSaved(INITIAL_CHECKPOINT, now)
      this.showCard(now)
      this.startWatch()
      this.publish(now)
    })
  }

  /** Try again after "Service could not start". */
  retryStart(): Promise<void> {
    const last = this.lastStart
    this.error = null
    return last ? this.start(last) : Promise.resolve()
  }

  pause(): Promise<void> {
    return this.enqueue(async () => {
      const now = ports.now()
      if (this.timed) {
        this.timed = pauseTimed(this.timed, now)
        await this.save('pause')
      } else if (this.rec) {
        this.applyTimeline([{ at: now, ev: { type: 'pause', at: now } }])
        await this.save('pause')
      } else return
      this.pushCard(now, true)
      this.publish(now)
    })
  }

  resume(): Promise<void> {
    return this.enqueue(async () => {
      const now = ports.now()
      if (this.timed) {
        this.timed = resumeTimed(this.timed, now)
        await this.save('resume')
      } else if (this.rec) {
        this.applyTimeline([{ at: now, ev: { type: 'resume', at: now } }])
        await this.save('resume')
      } else return
      this.pushCard(now, true)
      this.publish(now)
    })
  }

  lap(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.rec) return
      const now = ports.now()
      this.applyTimeline([{ at: now, ev: { type: 'lap', at: now }, lapCue: true }])
      await this.save('lap')
      this.publish(now)
    })
  }

  /** Ends the current interval or run/walk segment now; it becomes a lap. The position moves on by what was left. */
  skipRep(): Promise<void> {
    return this.enqueue(async () => {
      const iv = this.meta.plan?.intervals
      if (!this.rec || !iv) return
      const now = ports.now()
      const live = liveStats(this.rec, now)
      if (live.phase !== 'running') return
      const pos = intervalPosition(live.movingMs, iv, this.skipMs)
      if (pos.done) return
      this.skipMs += pos.remainingMs
      // The boundary is a lap and a cue: evaluate() sees the segment change and books both.
      this.evaluate(now)
      await this.save('skip')
      this.publish(now)
    })
  }

  /** "Restart location": the service is on but stopped delivering; start the updates again on the same recorder state. */
  restartLocation(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.rec) return
      const now = ports.now()
      try {
        await ports.source.restart({ title: 'Runr', body: 'Recording', color: accents.runr })
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e)
        this.publish(now)
        return
      }
      this.error = null
      this.resumedAt = now
      this.gps = 'ok'
      this.publish(now)
    })
  }

  mute(on: boolean): void {
    this.muted = on
    if (on) {
      try {
        ports.silence()
      } catch {
        /* nothing was speaking */
      }
    }
    this.publish()
  }

  /** Remember a promoted figure for this run's shape. */
  promote(hero: HeroKind): Promise<void> {
    return this.enqueue(async () => {
      const plan = this.meta.plan ?? null
      if (!this.active || !canPromote(plan, hero)) return
      this.remembered = hero
      this.publish()
      const repos = await this.repos()
      await repos.local.set(`ui.hero.${heroKey(plan)}`, hero)
    })
  }

  /** Discard: the recording goes, nothing is saved. */
  discard(): Promise<void> {
    return this.enqueue(async () => {
      const repos = await this.repos()
      await this.teardown(repos)
    })
  }

  /** Stop the source and the card, clear every checkpoint, forget the run. */
  private async teardown(repos: Repos): Promise<void> {
    this.stopWatch()
    try {
      ports.silence()
    } catch {
      /* ignore */
    }
    try {
      await ports.source.stop()
    } catch {
      /* the service may already be gone */
    }
    try {
      ports.card.hide()
    } catch {
      /* ignore */
    }
    await repos.recording.clear()
    await repos.local.remove(KV_TIMED)
    this.rec = null
    this.timed = null
    this.meta = {}
    this.prevLive = null
    this.gps = 'none'
    this.error = null
    this.publish()
  }

  /** Save the run and stop the service: returns the new run id for Finish; null when nothing was recorded (finishing while locking). */
  finish(): Promise<string | null> {
    return this.enqueue(async () => {
      const repos = await this.repos()
      const now = ports.now()
      if (this.timed) {
        const timed = this.timed
        const meta = this.meta
        const movingMs = timedMovingMs(timed, now)
        const run = await repos.runs.createManual({
          source: 'timed',
          startedAt: timed.startedAt,
          distanceM: 0,
          movingMs,
          name: planRunName(meta.plan, timed.startedAt, ports.tzOffsetMin()),
          shoeId: meta.shoeId ?? null,
          programDayId: meta.programDayId ?? null,
          reportState: 'none',
        })
        await this.teardown(repos)
        await this.clearUsedPlan(repos, meta)
        await repos.local.set('ui.welcomeSeen', true)
        return run.id
      }
      if (!this.rec) return null
      if (this.rec.phase === 'locking') {
        await this.teardown(repos)
        return null
      }
      const meta = this.meta
      this.rec = reduce(this.rec, { type: 'finish', at: now })
      const finished = summarize(this.rec, { weightKg: this.cfg.weightKg })
      const id = await this.persist(repos, finished, meta)
      await this.teardown(repos)
      return id
    })
  }

  private async persist(repos: Repos, finished: FinishedRun, meta: RecordingMeta): Promise<string> {
    const { run } = await repos.runs.create({
      finished,
      name: planRunName(meta.plan, finished.summary.startedAt, ports.tzOffsetMin()),
      plan: meta.plan ?? null,
      programDayId: meta.programDayId ?? null,
      shoeId: meta.shoeId ?? null,
      reportState: this.cfg.reportToRepr ? 'pending' : 'none',
      nibblState: this.cfg.reportToNibbl ? 'pending' : 'none',
    })
    await this.clearUsedPlan(repos, meta)
    await repos.local.set('ui.welcomeSeen', true)
    return run.id
  }

  /** The waiting plan was used (its ref travelled with the run): remove it. Just run leaves it for next time. */
  private async clearUsedPlan(repos: Repos, meta: RecordingMeta): Promise<void> {
    const ref = meta.plan?.ref
    if (!ref) return
    await consumePlan(repos, ref)
  }

  // ── attach, resume ─────────────────────────────────────────────────────────────────────────────────────

  /** Called once from the root layout after the database is ready. Never throws. */
  attach(repos: Repos): Promise<AttachOutcome> {
    return this.enqueue(async () => {
      try {
        this.repoOverride = repos
        if (this.active) return { kind: 'live' } as AttachOutcome
        // A time-only run needs no service: its clock is derived from the wall clock, so a rebuilt app simply carries on.
        const savedTimed = await repos.local.get<TimedSaved | null>(KV_TIMED, null)
        if (savedTimed?.timed) {
          await this.loadConfig(repos)
          this.timed = savedTimed.timed
          this.meta = savedTimed.meta
          this.freshRunState(savedTimed.meta.plan ?? null)
          this.restoreExtras(savedTimed.meta)
          this.gps = 'none'
          this.startWatch()
          this.publish()
          return { kind: 'live' } as AttachOutcome
        }
        const saved = await repos.recording.load()
        if (!saved) return { kind: 'none' } as AttachOutcome
        const phase = saved.state.phase
        if (phase !== 'running' && phase !== 'paused') {
          // Locking (nothing was recorded yet) or finished (already saved): nothing to resume.
          await repos.recording.clear()
          return { kind: 'none' } as AttachOutcome
        }
        const delivering = await ports.source.isRunning().catch(() => false)
        if (delivering) {
          await this.hydrateFromCheckpoint()
          this.publish()
          return { kind: 'live' } as AttachOutcome
        }
        const savedAt = saved.meta.savedAt ?? ports.now()
        return { kind: 'interrupted', timed: false, distanceM: saved.state.distanceM, movingMs: movingMsAt(saved.state, savedAt), savedAt } as AttachOutcome
      } catch {
        return { kind: 'none' } as AttachOutcome
      }
    })
  }

  /** Resume screen: restart the service on the loaded state; the engine's silence rule books the gap. */
  resumeInterrupted(): Promise<void> {
    return this.enqueue(async () => {
      if (this.active) return
      const repos = await this.repos()
      const saved = await repos.recording.load()
      if (!saved || (saved.state.phase !== 'running' && saved.state.phase !== 'paused')) return
      await this.loadConfig(repos)
      const now = ports.now()
      this.rec = saved.state
      this.meta = saved.meta
      this.freshRunState(saved.meta.plan ?? null)
      this.restoreExtras(saved.meta)
      this.gps = saved.state.phase === 'paused' ? 'ok' : 'silence'
      // The silence since the last save is not a fresh "GPS lost": say "GPS back" when a fix returns.
      this.cue = { ...this.cue, gpsLost: saved.state.phase === 'running' }
      this.resumedAt = now
      this.remembered = await repos.local.get<HeroKind | null>(`ui.hero.${heroKey(saved.meta.plan ?? null)}`, null)
      this.prevLive = liveStats(saved.state, now)
      try {
        await ports.source.restart({ title: 'Runr', body: 'Recording', color: accents.runr })
      } catch (e) {
        this.rec = null
        this.meta = {}
        this.error = e instanceof Error ? e.message : String(e)
        this.publish(now)
        return
      }
      await repos.local.set('ui.batteryCardDue', true)
      this.showCard(now)
      this.startWatch()
      this.publish(now)
    })
  }

  /** Resume screen: finish at `meta.savedAt`, then Finish. Returns the run id. */
  saveInterrupted(): Promise<string | null> {
    return this.enqueue(async () => {
      const repos = await this.repos()
      const saved = await repos.recording.load()
      if (!saved || (saved.state.phase !== 'running' && saved.state.phase !== 'paused')) return null
      await this.loadConfig(repos)
      const at = saved.meta.savedAt ?? ports.now()
      const finished = summarize(reduce(saved.state, { type: 'finish', at }), { weightKg: this.cfg.weightKg })
      const id = await this.persist(repos, finished, saved.meta)
      await repos.recording.clear()
      await repos.local.set('ui.batteryCardDue', true)
      return id
    })
  }
}

const core = new RunCore()

/** The singleton the app uses; tests may build their own with `core.reset()` and `setPorts`. */
export const runCore = core

export const runStore = {
  getSnapshot: core.getSnapshot,
  subscribe: core.subscribe,
  /** The snapshot as of `now`, for a ticking screen. */
  view: core.view,
}

/** One batch from the OS (or a fake source): sort, reduce, checkpoint, cues, card. */
export const ingest = core.ingest

// A headless start (the OS starts the app only for the task) must reach the writer without any screen.
setBatchHandler(ingest)
