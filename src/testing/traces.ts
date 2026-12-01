// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Seeded synthetic GPS traces. They are generated, not recorded: each starts in open sea in the Gulf of Guinea, so none
 * follows a real route, and no recorded GPS data is stored in this repository. The noise model
 * is the usual one for phone GPS: position error is correlated in time (AR(1), rho 0.8) with a standard deviation
 * of about accuracy/2.5, Doppler speed is good to ~0.15 m/s, and altitude is noisier than position.
 * Same seed, same trace, on any machine, so the committed JSON fixtures can be checked against this file.
 */
import { destination } from '../engine/geo'
import type { Sample } from '../engine/types'

export type Phase =
  | { run: number; speed: number; turns?: 'gentle' | 'grid'; accuracy?: number }
  | { stand: number; accuracy?: number }
  | { silent: number; speed: number }
  | { garbage: number; speed: number }
  | { spike: number }
  | { lap: true }

export interface TraceSpec {
  name: string
  description: string
  seed: number
  start: { lat: number; lon: number; at: number }
  /** Seconds of standing still while the GPS locks (accuracy falls from 32 m to ~6 m). */
  lockSeconds: number
  phases: Phase[]
  doppler: boolean
  baseAccuracy: number
  /** Altitude as a function of true distance run, metres. */
  altitude: (distanceM: number) => number
  hr: (tSec: number) => number | null
  cadence: (tSec: number) => number | null
}

export interface Trace {
  name: string
  description: string
  startAt: number
  samples: Sample[]
  /** Timestamps at which the lap button was pressed. */
  laps: number[]
  /** What really happened, for the tests to compare against. */
  truth: { distanceM: number; movingMs: number; standMs: number; silentMovingMs: number; silentMovingM: number }
}

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function generate(spec: TraceSpec): Trace {
  const rand = rng(spec.seed)
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())
  const samples: Sample[] = []
  const laps: number[] = []
  let { lat, lon } = spec.start
  let heading = 40
  let t = spec.start.at
  let dist = 0
  let ex = 0
  let ey = 0
  const truth = { distanceM: 0, movingMs: 0, standMs: 0, silentMovingMs: 0, silentMovingM: 0 }
  const round = (v: number, p: number): number => Math.round(v * 10 ** p) / 10 ** p

  const emit = (acc: number, speed: number | null, errScale = 1): void => {
    const sigma = (acc / 2.5) * errScale
    const rho = 0.8
    const k = Math.sqrt(1 - rho * rho)
    ex = rho * ex + k * sigma * gauss()
    ey = rho * ey + k * sigma * gauss()
    const obs = { lat: destination(lat, lon, 0, ey).lat, lon: destination(lat, lon, 90, ex).lon }
    const sec = (t - spec.start.at) / 1000
    samples.push({
      timestamp: t,
      lat: round(obs.lat, 6),
      lon: round(obs.lon, 6),
      accuracy: round(acc, 1),
      altitude: round(spec.altitude(dist) + 1.5 * gauss(), 1),
      speed: spec.doppler && speed !== null ? round(Math.max(0, speed + 0.15 * gauss()), 2) : null,
      heartRate: spec.hr(sec),
      cadence: spec.cadence(sec),
    })
  }

  const advance = (speed: number, turns: 'gentle' | 'grid' | undefined, sec: number): void => {
    if (turns === 'grid') {
      if (sec > 0 && Math.round(sec) % 45 === 0) heading += rand() < 0.5 ? 90 : -90
    } else {
      heading += 1.2 * gauss()
    }
    const next = destination(lat, lon, heading, speed)
    dist += speed
    truth.distanceM += speed
    lat = next.lat
    lon = next.lon
  }

  // GPS lock warm-up: standing, accuracy converging.
  for (let i = 0; i < spec.lockSeconds; i++) {
    const acc = Math.max(spec.baseAccuracy, 32 - i * 2.2)
    emit(acc, 0.05 + Math.abs(0.05 * gauss()))
    t += 1000
  }

  for (const ph of spec.phases) {
    if ('lap' in ph) {
      laps.push(t)
    } else if ('run' in ph) {
      for (let i = 0; i < ph.run; i++) {
        advance(ph.speed, ph.turns, i)
        truth.movingMs += 1000
        emit(ph.accuracy ?? spec.baseAccuracy + 1.5 * Math.abs(gauss()), ph.speed)
        t += 1000
      }
    } else if ('stand' in ph) {
      for (let i = 0; i < ph.stand; i++) {
        truth.standMs += 1000
        emit(ph.accuracy ?? spec.baseAccuracy + 3 * Math.abs(gauss()), 0.05 + Math.abs(0.08 * gauss()))
        t += 1000
      }
    } else if ('silent' in ph) {
      for (let i = 0; i < ph.silent; i++) {
        if (ph.speed > 0) {
          advance(ph.speed, undefined, i)
          truth.movingMs += 1000
          truth.silentMovingMs += 1000
          truth.silentMovingM += ph.speed
        } else {
          truth.standMs += 1000
        }
        t += 1000
      }
      ex = 0
      ey = 0
    } else if ('garbage' in ph) {
      for (let i = 0; i < ph.garbage; i++) {
        advance(ph.speed, undefined, i)
        truth.movingMs += 1000
        emit(70 + 80 * rand(), ph.speed, 1.6)
        t += 1000
      }
    } else if ('spike' in ph) {
      // One fix reported far away while the runner keeps running (multipath / cell-tower fallback).
      advance(3, undefined, 0)
      truth.movingMs += 1000
      const real = { lat, lon }
      const off = destination(lat, lon, 200, ph.spike)
      lat = off.lat
      lon = off.lon
      emit(spec.baseAccuracy, 3)
      lat = real.lat
      lon = real.lon
      t += 1000
    }
  }
  return { name: spec.name, description: spec.description, startAt: spec.start.at, samples, laps, truth }
}

const T0 = Date.UTC(2026, 9, 18, 7, 30, 0) // 2026-10-18 07:30 UTC
const flat = (): number => 82
const gentleHills = (d: number): number => 82 + 6 * Math.sin(d / 400) + 3 * Math.sin(d / 130)
const noSensor = (): null => null

export const SPECS: Record<string, TraceSpec> = {
  'steady-5k': {
    name: 'steady-5k',
    description: '5 km at 5:30/km on a gently winding road, phone in an armband, 12 s lock warm-up, HR and cadence from a strap.',
    seed: 11,
    start: { lat: 0.0, lon: 0.0, at: T0 },
    lockSeconds: 12,
    phases: [{ run: 1650, speed: 3.03 }],
    doppler: true,
    baseAccuracy: 5,
    altitude: gentleHills,
    hr: (s) => Math.round(138 + s * 0.017),
    cadence: () => 168,
  },
  'stop-and-go-city': {
    name: 'stop-and-go-city',
    description: '4 km through a street grid in urban-canyon GPS (accuracy 8-12 m), six red lights of 20-35 s where the runner stands still.',
    seed: 22,
    start: { lat: 0.2, lon: -0.2, at: T0 },
    lockSeconds: 14,
    phases: [
      { run: 130, speed: 3.2, turns: 'grid' }, { stand: 28 },
      { run: 160, speed: 3.2, turns: 'grid' }, { stand: 22 },
      { run: 140, speed: 3.3, turns: 'grid' }, { stand: 35 },
      { run: 150, speed: 3.1, turns: 'grid' }, { stand: 20 },
      { run: 170, speed: 3.2, turns: 'grid' }, { stand: 30 },
      { run: 120, speed: 3.3, turns: 'grid' }, { stand: 25 },
      { run: 150, speed: 3.2, turns: 'grid' },
    ],
    doppler: true,
    baseAccuracy: 9,
    altitude: flat,
    hr: noSensor,
    cadence: noSensor,
  },
  'gps-dropout': {
    name: 'gps-dropout',
    description: '3 km with a 40 s total GPS outage, 20 s of wild 70-150 m fixes before it, and one 200 m spike fix.',
    seed: 33,
    start: { lat: -0.2, lon: 0.2, at: T0 },
    lockSeconds: 10,
    phases: [
      { run: 420, speed: 3.0 },
      { spike: 200 },
      { run: 120, speed: 3.0 },
      { garbage: 20, speed: 3.0 },
      { silent: 40, speed: 3.0 },
      { run: 400, speed: 3.0 },
    ],
    doppler: true,
    baseAccuracy: 5,
    altitude: gentleHills,
    hr: noSensor,
    cadence: noSensor,
  },
  tunnel: {
    name: 'tunnel',
    description: '2.5 km with a 300 m tunnel (100 s with no fixes), poor 35-60 m fixes just before and after it, and no Doppler speed on this phone.',
    seed: 44,
    start: { lat: 0.3, lon: 0.3, at: T0 },
    lockSeconds: 10,
    phases: [
      { run: 300, speed: 3.0 },
      { garbage: 6, speed: 3.0 },
      { silent: 100, speed: 3.0 },
      { garbage: 6, speed: 3.0 },
      { run: 420, speed: 3.0 },
    ],
    doppler: false,
    baseAccuracy: 6,
    altitude: gentleHills,
    hr: noSensor,
    cadence: noSensor,
  },
  'phone-sleeps': {
    name: 'phone-sleeps',
    description: '3 km with a 5 minute stop where the OS delivered no fixes at all (Doze) while the runner stood at a water fountain.',
    seed: 55,
    start: { lat: -0.3, lon: -0.3, at: T0 },
    lockSeconds: 10,
    phases: [
      { run: 500, speed: 3.0 },
      { silent: 300, speed: 0 },
      { run: 500, speed: 3.0 },
    ],
    doppler: true,
    baseAccuracy: 5,
    altitude: flat,
    hr: noSensor,
    cadence: noSensor,
  },
  intervals: {
    name: 'intervals',
    description: '6 x (400 m fast at 4:00/km, 200 m jog at 6:30/km) with the lap button pressed at every change, 8 min warm-up jog.',
    seed: 66,
    start: { lat: 0.4, lon: 0.0, at: T0 },
    lockSeconds: 10,
    phases: [
      { run: 480, speed: 2.7 },
      ...Array.from({ length: 6 }, () => [
        { lap: true } as Phase, { run: 96, speed: 4.1667 } as Phase,
        { lap: true } as Phase, { run: 78, speed: 2.5641 } as Phase,
      ]).flat(),
      { lap: true },
    ],
    doppler: true,
    baseAccuracy: 4,
    altitude: flat,
    hr: (s) => Math.round(120 + Math.min(60, s * 0.06)),
    cadence: () => 172,
  },
}

export const generateAll = (): Record<string, Trace> => Object.fromEntries(Object.entries(SPECS).map(([k, v]) => [k, generate(v)]))
