// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The run recorder as a pure reducer.
 *
 *   state = createRecorder(config)
 *   state = reduce(state, { type: 'start', at })
 *   state = reduce(state, { type: 'sample', sample })   // as many as the OS delivers
 *   state = reduce(state, { type: 'finish', at })
 *
 * No clock reads, no timers, no I/O: every time comes from an event, so a recorded trace replays identically
 * and the whole state is plain JSON (the app saves it as a checkpoint and resumes after the OS kills it).
 *
 * Ported from the earlier Runr app (GpsAccumulator, run reducer, useAutoPause, splits) and reshaped into one reducer.
 * Deliberate differences from the earlier app, each covered by a test:
 *  - auto-pause is judged on EVERY sample, not only accepted ones (the earlier app only saw accepted fixes, and a standing
 *    runner produces none, so its pace window never went stale), and it takes effect when the runner stopped
 *    (the first slow sample), not 5 s later, so red lights do not inflate moving time;
 *  - a long silence with almost no displacement is a stop (watch or phone slept), a long silence with
 *    displacement is a dropout (tunnel): bridged by a straight line and reported as a Gap;
 *  - the track keeps cumulative distance and moving time per point, so splits, records and analysis never
 *    re-derive distance with a different rule than the headline number.
 */
import { adaptiveMinStepForFixes, FILTER_DEFAULTS, shouldAccept, type FilterOptions } from './filter'
import { haversine, paceSecPerKm } from './geo'
import { advanceLock, INITIAL_LOCK, LOCK_DEFAULTS, shouldForceLock, type LockOptions, type LockState } from './lock'
import { INITIAL_ELEVATION, stepElevation, type ElevationState } from './elevation'
import { emptyRejectCounts, type Gap, type Lap, type RejectReasonCounts, type Sample, type Split, type TrackPoint } from './types'

export interface RecorderConfig {
  /** Auto split length: 1000 for km, 1609.344 for miles. */
  splitDistanceM: number
  filter: FilterOptions
  lock: LockOptions
  /** Start on the first usable sample with no 3-fix lock (imports, tests of the later pipeline). */
  skipLock: boolean
  /** Window for the "current pace" average. */
  paceWindowMs: number
  autoPause: boolean
  /** Below this speed the runner counts as stopped (earlier app: 1 km/h; 0.5 m/s survives real standing-still noise). */
  pauseSpeedMps: number
  /** How long the stop must last before the pause is declared (it is back-dated to the stop). */
  pauseHoldMs: number
  /** Earlier app: 4 km/h. */
  resumeSpeedMps: number
  resumeSamples: number
  /** A manual pause normally waits for the user. */
  autoResumeManual: boolean
  /** Silence longer than this is either a stop or a dropout. */
  silenceMs: number
  /** Dropouts at least this long are reported as Gaps. */
  gapMs: number
  /** At most one kept track point per bucket. */
  trackBucketMs: number
  /** Partial last split shorter than this is dropped. */
  minPartialSplitM: number
  /**
   * Accuracy-weighted alpha-beta smoothing of the position before distance is measured. Raw phone fixes wander
   * a few metres sideways, which a polyline sums into +10..15% distance at jogging pace; smoothing brings that
   * to about +2% on a clear sky and +9% in an urban canyon (synthetic traces, see docs). Unlike a plain moving
   * average it has no lag at constant speed, so a stop does not swallow the last 20 m. Off for imports.
   */
  smoothing: boolean
}

export const DEFAULT_CONFIG: RecorderConfig = {
  splitDistanceM: 1000,
  filter: FILTER_DEFAULTS,
  lock: LOCK_DEFAULTS,
  skipLock: false,
  paceWindowMs: 30_000,
  autoPause: true,
  pauseSpeedMps: 0.5,
  pauseHoldMs: 5_000,
  resumeSpeedMps: 4 / 3.6,
  resumeSamples: 2,
  autoResumeManual: false,
  silenceMs: 15_000,
  gapMs: 10_000,
  trackBucketMs: 1_000,
  minPartialSplitM: 100,
  smoothing: true,
}

/** Settings for replaying a file: no lock, no accuracy to judge, nobody to ask. */
export const IMPORT_CONFIG: Partial<RecorderConfig> = {
  skipLock: true,
  smoothing: false,
  // Files may be sampled every 10-30 s ("smart recording"): only a long silence counts as a stop or dropout.
  silenceMs: 60_000,
  gapMs: 60_000,
  filter: { ...FILTER_DEFAULTS, requireAccuracy: false },
}

export type Phase = 'idle' | 'locking' | 'running' | 'paused' | 'finished'

interface MotionState {
  /** Recent samples of usable accuracy, newest last, at most ~8 s. */
  recent: Sample[]
  slowSince: number | null
  fastCount: number
  firstFastAt: number | null
}

export interface RecorderState {
  v: 1
  config: RecorderConfig
  phase: Phase
  requestedAt: number | null
  lock: LockState
  startedAt: number | null
  finishedAt: number | null
  pause: { at: number; kind: 'manual' | 'auto' } | null
  /** Sum of closed pauses. */
  pausedMs: number
  autoPauseCount: number
  seg: number
  lastFix: Sample | null
  anchor: Sample | null
  /** Alpha-beta filter state the next fix is blended into (degrees, degrees per second). */
  smooth: Smoother | null
  lastSampleAt: number | null
  lastGood: Sample | null
  pendingGapFrom: number | null
  distanceM: number
  /** Distance and moving time at the last distance update (split interpolation). */
  mark: { d: number; m: number }
  acceptedFixes: number
  rejectedFixes: number
  rejectionCounts: RejectReasonCounts
  /** Consecutive 'impossible-speed' rejections that agree with each other (the runner is somewhere new, or lastFix was a bad first fix). Optional: older checkpoints lack it. */
  jump?: { n: number; last: Sample } | null
  window: Array<{ t: number; d: number }>
  track: TrackPoint[]
  splits: Split[]
  laps: Lap[]
  gaps: Gap[]
  elevation: ElevationState
  motion: MotionState
}

export type RecorderEvent =
  | { type: 'start'; at: number }
  | { type: 'sample'; sample: Sample }
  | { type: 'pause'; at: number }
  | { type: 'resume'; at: number }
  | { type: 'lap'; at: number }
  | { type: 'finish'; at: number }

export function createRecorder(config: Partial<RecorderConfig> = {}): RecorderState {
  return {
    v: 1,
    config: { ...DEFAULT_CONFIG, ...config },
    phase: 'idle',
    requestedAt: null,
    lock: INITIAL_LOCK,
    startedAt: null,
    finishedAt: null,
    pause: null,
    pausedMs: 0,
    autoPauseCount: 0,
    seg: 0,
    lastFix: null,
    anchor: null,
    smooth: null,
    lastSampleAt: null,
    lastGood: null,
    pendingGapFrom: null,
    distanceM: 0,
    mark: { d: 0, m: 0 },
    acceptedFixes: 0,
    rejectedFixes: 0,
    rejectionCounts: emptyRejectCounts(),
    window: [],
    track: [],
    splits: [],
    laps: [],
    gaps: [],
    elevation: INITIAL_ELEVATION,
    motion: { recent: [], slowSince: null, fastCount: 0, firstFastAt: null },
  }
}

/** Pause-corrected time at instant `t` (frozen while paused, final once finished). */
export function movingMsAt(s: RecorderState, t: number): number {
  if (s.startedAt === null) return 0
  const end = s.phase === 'finished' ? (s.finishedAt ?? t) : s.pause ? s.pause.at : t
  return Math.max(0, end - s.startedAt - s.pausedMs)
}

const FRESH_MOTION: MotionState = { recent: [], slowSince: null, fastCount: 0, firstFastAt: null }
const validSpeed = (v: number | null): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** Speed of the runner right now: Doppler when the device gives one, else displacement over 3-6 s minus GPS noise. */
function estimateSpeed(recent: Sample[], s: Sample): number | null {
  const doppler = validSpeed(s.speed)
  if (doppler !== null) return doppler
  const ref = recent.find((r) => s.timestamp - r.timestamp <= 6_000 && s.timestamp - r.timestamp >= 3_000)
  if (!ref) return null
  const span = (s.timestamp - ref.timestamp) / 1000
  const noise = Math.min(8, Math.max(2, 0.5 * Math.max(ref.accuracy ?? 0, s.accuracy ?? 0)))
  return Math.max(0, haversine(ref.lat, ref.lon, s.lat, s.lon) - noise) / span
}

export function reduce(state: RecorderState, event: RecorderEvent): RecorderState {
  switch (event.type) {
    case 'start':
      return state.phase === 'idle' ? { ...state, phase: 'locking', requestedAt: event.at } : state
    case 'sample':
      return onSample(state, event.sample)
    case 'pause':
      if (state.phase === 'running') return { ...state, phase: 'paused', pause: { at: event.at, kind: 'manual' } }
      // An auto-pause is a pause the runner can take over: Pause on the card or the screen makes it manual (same instant, so moving time is unchanged),
      // and from then on the runner starting to move again does not resume it.
      if (state.phase === 'paused' && state.pause?.kind === 'auto') return { ...state, pause: { at: state.pause.at, kind: 'manual' } }
      return state
    case 'resume':
      return state.phase === 'paused' ? resumeAt(state, event.at) : state
    case 'lap':
      return onLap(state, event.at)
    case 'finish':
      return onFinish(state, event.at)
  }
}

/** Feed a whole trace: start, every sample, finish. The finish defaults to the last sample's time. */
export function replay(samples: Sample[], config: Partial<RecorderConfig> = {}, opts: { finishAt?: number } = {}): RecorderState {
  let s = createRecorder(config)
  if (!samples.length) return s
  s = reduce(s, { type: 'start', at: samples[0].timestamp })
  for (const sample of samples) s = reduce(s, { type: 'sample', sample })
  return reduce(s, { type: 'finish', at: opts.finishAt ?? samples[samples.length - 1].timestamp })
}

// ── events ───────────────────────────────────────────────────────────────────

function resumeAt(s: RecorderState, at: number): RecorderState {
  if (!s.pause) return s
  return {
    ...s,
    phase: 'running',
    pausedMs: s.pausedMs + Math.max(0, at - s.pause.at),
    pause: null,
    seg: s.seg + 1,
    // The stop may have moved us anywhere: never join the old and new anchor, and restart the pace window.
    anchor: null,
    smooth: null,
    lastFix: null,
    window: [],
    pendingGapFrom: null,
    motion: FRESH_MOTION,
  }
}

function onLap(s: RecorderState, at: number): RecorderState {
  if (s.phase !== 'running' && s.phase !== 'paused') return s
  const movingMs = movingMsAt(s, at)
  const prev = s.laps[s.laps.length - 1]
  const lapDistanceM = s.distanceM - (prev?.distanceM ?? 0)
  const lapDurationMs = movingMs - (prev?.movingMs ?? 0)
  if (lapDurationMs <= 0) return s
  const lap: Lap = {
    index: s.laps.length + 1,
    movingMs,
    distanceM: s.distanceM,
    lapDistanceM,
    lapDurationMs,
    lapPaceSecPerKm: paceSecPerKm(lapDistanceM, lapDurationMs),
  }
  return { ...s, laps: [...s.laps, lap] }
}

function onFinish(s: RecorderState, at: number): RecorderState {
  if (s.phase === 'idle' || s.phase === 'finished') return s
  if (s.phase === 'locking') return { ...s, phase: 'finished', startedAt: at, finishedAt: at }
  const pausedMs = s.pause ? s.pausedMs + Math.max(0, at - s.pause.at) : s.pausedMs
  return { ...s, phase: 'finished', finishedAt: at, pausedMs, pause: null }
}

// ── samples ──────────────────────────────────────────────────────────────────

function onSample(s: RecorderState, sample: Sample): RecorderState {
  if (s.phase === 'locking') return onLockingSample(s, sample)
  if (s.phase === 'running') return onRunningSample(s, sample)
  if (s.phase === 'paused') return onPausedSample(s, sample)
  return s
}

function onLockingSample(s: RecorderState, sample: Sample): RecorderState {
  const waited = sample.timestamp - (s.requestedAt ?? sample.timestamp)
  let ready: boolean
  let lock = s.lock
  if (s.config.skipLock) {
    ready = true
  } else {
    const r = advanceLock(s.lock, sample, s.config.lock)
    ready = r.ready || shouldForceLock(waited, sample, s.config.lock)
    lock = r.state
  }
  if (!ready) return { ...s, lock }
  // The locking fix becomes the first fix of the run.
  const started: RecorderState = {
    ...s,
    lock: INITIAL_LOCK,
    phase: 'running',
    startedAt: sample.timestamp,
    lastSampleAt: sample.timestamp,
    lastGood: sample,
    mark: { d: 0, m: 0 },
  }
  return acceptFix(started, sample, null)
}

function pushRecent(m: MotionState, sample: Sample, maxAccuracy: number): Sample[] {
  if (sample.accuracy != null && (sample.accuracy <= 0 || sample.accuracy > maxAccuracy)) return m.recent
  const recent = [...m.recent, sample].filter((r) => sample.timestamp - r.timestamp <= 8_000)
  return recent
}

function onPausedSample(s: RecorderState, sample: Sample): RecorderState {
  const pause = s.pause
  if (!pause) return s
  const recent = pushRecent(s.motion, sample, s.config.filter.maxAccuracyM)
  const next: RecorderState = { ...s, lastSampleAt: sample.timestamp, motion: { ...s.motion, recent } }
  if (!(pause.kind === 'auto' || s.config.autoResumeManual)) return next
  const v = estimateSpeed(s.motion.recent, sample)
  if (v === null || v < s.config.resumeSpeedMps) return { ...next, motion: { ...next.motion, fastCount: 0, firstFastAt: null } }
  const fastCount = s.motion.fastCount + 1
  const firstFastAt = s.motion.firstFastAt ?? sample.timestamp
  if (fastCount < s.config.resumeSamples) return { ...next, motion: { ...next.motion, fastCount, firstFastAt } }
  const resumed = resumeAt(next, firstFastAt)
  return onRunningSample({ ...resumed, motion: { ...FRESH_MOTION, recent } }, sample, true)
}

function onRunningSample(s0: RecorderState, sample: Sample, fromResume = false): RecorderState {
  const cfg = s0.config
  let s: RecorderState = s0

  // Silence before this sample: a stop (nothing moved) or a dropout (we kept moving, GPS did not tell us).
  if (!fromResume && s.lastSampleAt !== null && sample.timestamp - s.lastSampleAt > cfg.silenceMs) {
    const from = s.lastGood ?? s.lastFix
    const dt = (sample.timestamp - s.lastSampleAt) / 1000
    const implied = from ? haversine(from.lat, from.lon, sample.lat, sample.lon) / dt : 0
    if (implied < cfg.pauseSpeedMps) {
      s = {
        ...s,
        pausedMs: s.pausedMs + (sample.timestamp - s.lastSampleAt),
        autoPauseCount: s.autoPauseCount + 1,
        seg: s.seg + 1,
        anchor: null,
        smooth: null,
        lastFix: null,
        window: [],
        motion: FRESH_MOTION,
      }
    } else if (sample.timestamp - s.lastSampleAt >= cfg.gapMs) {
      s = { ...s, pendingGapFrom: s.lastSampleAt }
    }
  }

  // Motion: auto-pause on every sample of usable accuracy.
  const recent = pushRecent(s.motion, sample, cfg.filter.maxAccuracyM)
  let motion: MotionState = { ...s.motion, recent }
  if (cfg.autoPause && !fromResume) {
    const v = estimateSpeed(s.motion.recent, sample)
    if (v !== null) {
      if (v < cfg.pauseSpeedMps) {
        const slowSince = motion.slowSince ?? sample.timestamp
        motion = { ...motion, slowSince }
        if (sample.timestamp - slowSince >= cfg.pauseHoldMs) return autoPause({ ...s, motion, lastSampleAt: sample.timestamp }, slowSince)
      } else {
        motion = { ...motion, slowSince: null }
      }
    }
  }
  s = { ...s, motion, lastSampleAt: sample.timestamp }
  if (sample.accuracy == null || (sample.accuracy > 0 && sample.accuracy <= cfg.filter.maxAccuracyM)) s = { ...s, lastGood: sample }

  const decision = shouldAccept(s.lastFix, sample, cfg.filter)
  if (!decision.accepted) {
    if (decision.reason === 'impossible-speed') {
      const jump = nextJump(s.jump ?? null, sample, cfg.filter.maxSpeedMps)
      if (jump.n >= JUMP_REANCHOR_FIXES) {
        // Several fixes in a row agree with each other and disagree with lastFix: lastFix is the odd one out (a bad first fix, or the phone moved
        // without us, e.g. a long dropout). Start a new segment here instead of rejecting the whole rest of the run. No distance is credited for the jump.
        return acceptFix({ ...s, anchor: null, smooth: null, lastFix: null, window: [], seg: s.seg + 1, jump: null }, sample, null)
      }
      return {
        ...s,
        jump,
        rejectedFixes: s.rejectedFixes + 1,
        rejectionCounts: { ...s.rejectionCounts, [decision.reason]: s.rejectionCounts[decision.reason] + 1 },
      }
    }
    return {
      ...s,
      rejectedFixes: s.rejectedFixes + 1,
      rejectionCounts: { ...s.rejectionCounts, [decision.reason]: s.rejectionCounts[decision.reason] + 1 },
    }
  }
  return acceptFix(s, sample, s.pendingGapFrom)
}

/** How many agreeing 'impossible-speed' rejections in a row make the filter give up on lastFix. */
export const JUMP_REANCHOR_FIXES = 5

function nextJump(prev: { n: number; last: Sample } | null, sample: Sample, maxSpeedMps: number): { n: number; last: Sample } {
  if (prev) {
    const dtSec = (sample.timestamp - prev.last.timestamp) / 1000
    if (dtSec > 0 && haversine(prev.last.lat, prev.last.lon, sample.lat, sample.lon) / dtSec <= maxSpeedMps) return { n: prev.n + 1, last: sample }
  }
  return { n: 1, last: sample }
}

/** Declare the pause as of the instant the runner stopped and drop the wobble recorded since. */
function autoPause(s: RecorderState, stoppedAt: number): RecorderState {
  const track = s.track.filter((p) => p.timestamp <= stoppedAt)
  const distanceM = track.length ? track[track.length - 1].distanceM : 0
  return {
    ...s,
    phase: 'paused',
    pause: { at: stoppedAt, kind: 'auto' },
    autoPauseCount: s.autoPauseCount + 1,
    track,
    distanceM,
    splits: s.splits.filter((sp) => sp.endDistanceM <= distanceM),
    mark: { d: distanceM, m: movingMsAt({ ...s, pause: { at: stoppedAt, kind: 'auto' } }, stoppedAt) },
    motion: { ...FRESH_MOTION, recent: s.motion.recent },
  }
}

function acceptFix(s: RecorderState, sample: Sample, gapFrom: number | null): RecorderState {
  const cfg = s.config
  const moving = movingMsAt(s, sample.timestamp)
  const sm = cfg.smoothing ? smoothStep(gapFrom !== null ? null : s.smooth, sample) : null
  // From here on the fix sits at its smoothed position; the raw sample stays as lastFix for the filter.
  const fix: Sample = sm ? { ...sample, lat: sm.lat, lon: sm.lon } : sample
  let { distanceM, anchor, mark, splits } = s
  let captured = false
  let gaps = s.gaps

  if (!anchor) {
    anchor = fix
    mark = { d: distanceM, m: moving }
    captured = true
  } else {
    const dd = haversine(anchor.lat, anchor.lon, fix.lat, fix.lon)
    if (dd >= adaptiveMinStepForFixes(anchor, fix)) {
      const newDistance = distanceM + dd
      splits = crossSplits(splits, cfg.splitDistanceM, mark, { d: newDistance, m: moving })
      if (gapFrom !== null) gaps = [...gaps, { startedAt: gapFrom, endedAt: sample.timestamp, bridgedM: dd }]
      distanceM = newDistance
      mark = { d: newDistance, m: moving }
      anchor = fix
      captured = true
    }
  }

  let track = s.track
  let elevation = s.elevation
  if (captured) {
    const point: TrackPoint = {
      timestamp: sample.timestamp,
      lat: fix.lat,
      lon: fix.lon,
      accuracy: sample.accuracy,
      altitude: sample.altitude,
      distanceM,
      movingMs: moving,
      seg: s.seg,
      heartRate: finite(sample.heartRate),
      cadence: finite(sample.cadence),
    }
    const last = track[track.length - 1]
    if (last && last.seg === point.seg && point.timestamp - last.timestamp < cfg.trackBucketMs) {
      track = [...track.slice(0, -1), point]
    } else {
      track = [...track, point]
      elevation = stepElevation(elevation, sample.altitude)
    }
  }

  const window = [...s.window, { t: sample.timestamp, d: distanceM }].filter((w) => sample.timestamp - w.t <= cfg.paceWindowMs)
  return {
    ...s,
    distanceM,
    anchor,
    smooth: sm,
    mark,
    splits,
    gaps,
    track,
    elevation,
    window,
    lastFix: sample,
    jump: null,
    acceptedFixes: s.acceptedFixes + 1,
    pendingGapFrom: null,
  }
}

export interface Smoother {
  lat: number
  lon: number
  vLat: number
  vLon: number
  t: number
}

/**
 * Alpha-beta filter per axis with alpha from the fix's accuracy (sharp 5 m fix: 0.5, 20 m fix: 0.15) and the
 * critically damped beta. Restarts from the raw fix after 5 s of silence.
 */
function smoothStep(prev: Smoother | null, z: Sample): Smoother {
  if (!prev || z.timestamp - prev.t > 5_000 || z.timestamp <= prev.t) return { lat: z.lat, lon: z.lon, vLat: 0, vLon: 0, t: z.timestamp }
  const dt = (z.timestamp - prev.t) / 1000
  const a = z.accuracy != null && z.accuracy > 0 ? Math.min(0.5, Math.max(0.15, 2 / z.accuracy)) : 0.5
  const b = (a * a) / (2 - a)
  const pLat = prev.lat + prev.vLat * dt
  const pLon = prev.lon + prev.vLon * dt
  const rLat = z.lat - pLat
  const rLon = z.lon - pLon
  return { lat: pLat + a * rLat, lon: pLon + a * rLon, vLat: prev.vLat + (b / dt) * rLat, vLon: prev.vLon + (b / dt) * rLon, t: z.timestamp }
}

const finite = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null)

/** Emit a split for every boundary crossed between two distance updates, timed by linear interpolation. */
function crossSplits(splits: Split[], unit: number, from: { d: number; m: number }, to: { d: number; m: number }): Split[] {
  const out = [...splits]
  let k = out.length
  let prevEnd = out.length ? out[out.length - 1].endMovingMs : 0
  while ((k + 1) * unit <= to.d + 1e-9) {
    const boundary = (k + 1) * unit
    const t = to.d > from.d ? from.m + ((to.m - from.m) * (boundary - from.d)) / (to.d - from.d) : to.m
    const endMovingMs = Math.round(t)
    out.push({
      index: k + 1,
      distanceM: unit,
      durationMs: endMovingMs - prevEnd,
      paceSecPerKm: paceSecPerKm(unit, endMovingMs - prevEnd),
      endMovingMs,
      endDistanceM: boundary,
      partial: false,
    })
    prevEnd = endMovingMs
    k++
  }
  return out
}

// ── live read-out ────────────────────────────────────────────────────────────

export interface LiveStats {
  phase: Phase
  paused: 'manual' | 'auto' | null
  distanceM: number
  movingMs: number
  elapsedMs: number
  currentPaceSecPerKm: number | null
  averagePaceSecPerKm: number | null
  lastFix: Sample | null
  acceptedFixes: number
  rejectedFixes: number
  rejectionCounts: RejectReasonCounts
  completedSplits: number
  lapCount: number
  elevationGainM: number
  elevationLossM: number
}

const PACE_MIN_SEC_KM = 120
const PACE_MAX_SEC_KM = 1_800

/** What the screen shows at instant `now`. Current pace is null when paused, stale (no fix for 10 s) or absurd. */
export function liveStats(s: RecorderState, now: number): LiveStats {
  const movingMs = movingMsAt(s, now)
  let current: number | null = null
  const w = s.window
  if (s.phase === 'running' && w.length >= 2 && now - w[w.length - 1].t <= 10_000) {
    const dt = w[w.length - 1].t - w[0].t
    const dd = w[w.length - 1].d - w[0].d
    const p = dt > 0 && dd > 0 ? paceSecPerKm(dd, dt) : null
    current = p !== null && p >= PACE_MIN_SEC_KM && p <= PACE_MAX_SEC_KM ? p : null
  }
  const end = s.phase === 'finished' ? (s.finishedAt ?? now) : now
  return {
    phase: s.phase,
    paused: s.pause?.kind ?? null,
    distanceM: s.distanceM,
    movingMs,
    elapsedMs: s.startedAt === null ? 0 : Math.max(0, end - s.startedAt),
    currentPaceSecPerKm: current,
    averagePaceSecPerKm: paceSecPerKm(s.distanceM, movingMs),
    lastFix: s.lastFix,
    acceptedFixes: s.acceptedFixes,
    rejectedFixes: s.rejectedFixes,
    rejectionCounts: s.rejectionCounts,
    completedSplits: s.splits.length,
    lapCount: s.laps.length,
    elevationGainM: Math.round(s.elevation.gain),
    elevationLossM: Math.round(s.elevation.loss),
  }
}
