// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { createRecorder, reduce, summarize, type FinishedRun, type RecorderConfig, type RecorderEvent, type RecorderState } from '../engine'
import { destination } from '../engine/geo'
import type { Sample } from '../engine/types'
import type { Trace } from './traces'

export const T0 = Date.UTC(2026, 9, 18, 7, 30, 0)

/** Noise-free straight line heading north at constant speed, one fix per second, starting at `from` seconds. */
export function line(seconds: number, speed: number, o: { from?: number; lat?: number; lon?: number; accuracy?: number | null; doppler?: boolean; heading?: number; altitude?: (i: number) => number | null } = {}): Sample[] {
  const lat0 = o.lat ?? 0.5
  const lon0 = o.lon ?? 0.5
  return Array.from({ length: seconds }, (_, i) => {
    const p = destination(lat0, lon0, o.heading ?? 0, speed * i)
    return {
      timestamp: T0 + ((o.from ?? 0) + i) * 1000,
      lat: p.lat,
      lon: p.lon,
      accuracy: o.accuracy === undefined ? 5 : o.accuracy,
      altitude: o.altitude ? o.altitude(i) : null,
      speed: o.doppler === false ? null : speed,
      heartRate: null,
      cadence: null,
    }
  })
}

/** A stationary stretch at the end of `prev`: same position, ~zero speed, fuzzy accuracy. */
export function stand(prev: Sample, seconds: number, accuracy = 8): Sample[] {
  return Array.from({ length: seconds }, (_, i) => ({ ...prev, timestamp: prev.timestamp + (i + 1) * 1000, accuracy, speed: 0.05 }))
}

export function feed(samples: Sample[], cfg: Partial<RecorderConfig> = {}, o: { events?: RecorderEvent[]; finish?: boolean } = {}): RecorderState {
  let s = createRecorder(cfg)
  s = reduce(s, { type: 'start', at: samples[0].timestamp })
  for (const e of mergeEvents(samples, o.events ?? [])) s = reduce(s, e)
  if (o.finish !== false) s = reduce(s, { type: 'finish', at: samples[samples.length - 1].timestamp })
  return s
}

const when = (e: RecorderEvent): number => (e.type === 'sample' ? e.sample.timestamp : e.at)

export function mergeEvents(samples: Sample[], events: RecorderEvent[]): RecorderEvent[] {
  const all: RecorderEvent[] = [...samples.map((sample) => ({ type: 'sample', sample }) as RecorderEvent), ...events]
  return all.sort((a, b) => when(a) - when(b))
}

/** Replay a fixture trace the way the app would: start, samples interleaved with lap presses, finish. */
export function runTrace(t: Trace, cfg: Partial<RecorderConfig> = {}): { state: RecorderState; finished: FinishedRun } {
  let s = createRecorder(cfg)
  s = reduce(s, { type: 'start', at: t.startAt })
  const laps: RecorderEvent[] = t.laps.map((at) => ({ type: 'lap', at }))
  for (const e of mergeEvents(t.samples, laps)) s = reduce(s, e)
  s = reduce(s, { type: 'finish', at: t.samples[t.samples.length - 1].timestamp })
  return { state: s, finished: summarize(s) }
}

export const within = (actual: number, expected: number, pct: number): boolean => Math.abs(actual - expected) <= (Math.abs(expected) * pct) / 100
