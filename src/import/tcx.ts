// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Sample } from '../engine/types'
import { child, children, descendants, num, parseXml, textOf, time } from './xml'
import { ImportError, type ImportedActivity } from './types'

/** Garmin writes running cadence per foot (strides/min); under 120 it cannot be steps/min, so double it. */
const toSpm = (c: number): number => (c < 120 ? c * 2 : c)

export function parseTcx(text: string): ImportedActivity[] {
  const root = parseXml(text).children.find((n) => n.name === 'TrainingCenterDatabase')
  if (!root) throw new ImportError('Not a TCX file')
  const activities = children(child(root, 'Activities'), 'Activity')
  const running = activities.filter((a) => {
    const sport = (a.attrs.Sport ?? '').toLowerCase()
    return sport === '' || sport === 'running'
  })
  if (!running.length) throw new ImportError(activities.length ? 'TCX contains no running activity' : 'TCX has no activities')

  return running.map((act): ImportedActivity => {
    const warnings: string[] = []
    const laps = children(act, 'Lap')
    const samples: Sample[] = []
    let noPosition = 0
    for (const lap of laps) {
      for (const track of children(lap, 'Track')) {
        for (const tp of children(track, 'Trackpoint')) {
          const t = time(textOf(child(tp, 'Time')))
          const pos = child(tp, 'Position')
          const lat = num(textOf(child(pos, 'LatitudeDegrees')))
          const lon = num(textOf(child(pos, 'LongitudeDegrees')))
          if (t === null || lat === null || lon === null) {
            noPosition++
            continue
          }
          const hr = num(textOf(child(child(tp, 'HeartRateBpm'), 'Value')))
          const cad = num(textOf(child(tp, 'Cadence')) ?? textOf(descendants(tp, 'RunCadence')[0]))
          samples.push({ timestamp: t, lat, lon, accuracy: null, altitude: num(textOf(child(tp, 'AltitudeMeters'))), speed: null, heartRate: hr, cadence: cad === null ? null : toSpm(cad) })
        }
      }
    }
    if (noPosition) warnings.push(`${noPosition} trackpoints without a position were skipped`)
    samples.sort((a, b) => a.timestamp - b.timestamp)

    const sum = (field: string): number => laps.reduce((a, l) => a + (num(textOf(child(l, field))) ?? 0), 0)
    const distanceM = sum('DistanceMeters')
    const movingMs = sum('TotalTimeSeconds') * 1000
    const lapCadence = laps.map((l) => num(textOf(child(l, 'Cadence')))).filter((c): c is number => c !== null)
    const startedAt = time(textOf(child(act, 'Id'))) ?? time(laps[0]?.attrs.StartTime) ?? samples[0]?.timestamp ?? null
    if (startedAt === null) throw new ImportError('TCX activity has no start time')
    if (samples.length < 2 && !(distanceM > 0 && movingMs > 0)) throw new ImportError('TCX activity has no positions and no totals')
    if (samples.length < 2) warnings.push('No GPS track in this activity (treadmill?); kept the totals only')
    return {
      format: 'tcx',
      name: textOf(child(act, 'Notes')),
      sport: act.attrs.Sport ?? null,
      startedAt,
      samples: samples.length >= 2 ? samples : [],
      declared: {
        ...(distanceM > 0 ? { distanceM } : {}),
        ...(movingMs > 0 ? { movingMs } : {}),
        ...(lapCadence.length ? { cadence: Math.round(toSpm(lapCadence.reduce((a, b) => a + b, 0) / lapCadence.length)) } : {}),
      },
      warnings,
    }
  })
}
