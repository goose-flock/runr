// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { estimateCaloriesKcal, resolveWeight } from '../engine/calories'
import { paceSecPerKm } from '../engine/geo'
import { IMPORT_CONFIG, replay } from '../engine/recorder'
import { emptyRejectCounts } from '../engine/types'
import { summarize, type FinishedRun } from '../engine/summary'
import { parseFit } from './fit'
import { parseGpx } from './gpx'
import { parseTcx } from './tcx'
import { ImportError, type ImportedActivity, type ImportFormat } from './types'

export { exportGpx } from './gpx'
export { parseFit } from './fit'
export { parseGpx } from './gpx'
export { parseTcx } from './tcx'
export * from './types'

const decode = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b)

/** File type from content first (a share intent often loses the extension), then from the name. */
export function sniffFormat(name: string, bytes: Uint8Array): ImportFormat | null {
  if (bytes.length >= 12 && String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === '.FIT') return 'fit'
  const head = decode(bytes.subarray(0, Math.min(bytes.length, 4096)))
  if (/<gpx[\s>]/i.test(head)) return 'gpx'
  if (/<TrainingCenterDatabase[\s>]/i.test(head)) return 'tcx'
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  return ext === 'gpx' || ext === 'tcx' || ext === 'fit' ? ext : null
}

export function parseActivities(name: string, bytes: Uint8Array): ImportedActivity[] {
  const format = sniffFormat(name, bytes)
  if (format === 'fit') return [parseFit(bytes)]
  if (format === 'gpx') return [parseGpx(decode(bytes))]
  if (format === 'tcx') return parseTcx(decode(bytes))
  throw new ImportError('Only GPX, TCX and FIT files can be imported')
}

/** Run an imported activity through the same engine as a recorded one. */
export function activityToFinished(a: ImportedActivity, opts: { weightKg?: number | null; splitDistanceM?: number } = {}): FinishedRun {
  if (a.samples.length < 2) return totalsOnly(a, opts.weightKg)
  const state = replay(a.samples, { ...IMPORT_CONFIG, ...(opts.splitDistanceM ? { splitDistanceM: opts.splitDistanceM } : {}) })
  return summarize(state, { weightKg: opts.weightKg, declared: a.declared })
}

/** Stable key so importing the same file twice is a no-op. */
export function importKey(a: ImportedActivity, _finished?: FinishedRun | null): string {
  // Format + start time only: a distance in the key would change whenever the engine's filtering is tuned.
  return `${a.format}:${a.startedAt}`
}

/** A treadmill or indoor file: no track, only the totals the device wrote. */
function totalsOnly(a: ImportedActivity, weightKg?: number | null): FinishedRun {
  const distanceM = a.declared.distanceM ?? 0
  const movingMs = a.declared.movingMs ?? 0
  const w = resolveWeight(weightKg)
  return {
    track: [],
    splits: [],
    summary: {
      v: 1,
      startedAt: a.startedAt,
      endedAt: a.startedAt + movingMs,
      elapsedMs: movingMs,
      movingMs,
      pausedMs: 0,
      distanceM,
      avgPaceSecPerKm: paceSecPerKm(distanceM, movingMs),
      avgSpeedMps: movingMs > 0 ? distanceM / (movingMs / 1000) : null,
      elevationGainM: Math.round(a.declared.elevationGainM ?? 0),
      elevationLossM: Math.round(a.declared.elevationLossM ?? 0),
      minAltitudeM: null,
      maxAltitudeM: null,
      avgHeartRate: null,
      maxHeartRate: null,
      avgCadence: a.declared.cadence ?? null,
      caloriesKcal: estimateCaloriesKcal(distanceM, movingMs, w.weightKg),
      calorieWeightKg: w.weightKg,
      calorieUsedDefaultWeight: w.usedDefault,
      splitDistanceM: 1000,
      bestEfforts: [],
      laps: [],
      quality: { acceptedFixes: 0, rejectedFixes: 0, rejectionCounts: emptyRejectCounts(), gaps: [], gapMs: 0, autoPauses: 0, segments: 0 },
    },
  }
}
