// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Sample, TrackPoint } from '../engine/types'
import { child, children, descendants, num, parseXml, textOf, time } from './xml'
import { ImportError, type ImportedActivity } from './types'

export function parseGpx(text: string): ImportedActivity {
  const root = parseXml(text).children.find((n) => n.name === 'gpx')
  if (!root) throw new ImportError('Not a GPX file')
  const warnings: string[] = []
  const trks = children(root, 'trk')
  if (!trks.length) throw new ImportError('GPX has no track (only routes or waypoints)')
  const samples: Sample[] = []
  let dropped = 0
  for (const trk of trks) {
    for (const seg of children(trk, 'trkseg')) {
      for (const pt of children(seg, 'trkpt')) {
        const lat = num(pt.attrs.lat)
        const lon = num(pt.attrs.lon)
        const t = time(textOf(child(pt, 'time')))
        if (lat === null || lon === null || t === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
          dropped++
          continue
        }
        const hr = num(textOf(descendants(pt, 'hr')[0]))
        const cad = num(textOf(descendants(pt, 'cad')[0]) ?? textOf(descendants(pt, 'cadence')[0]))
        samples.push({ timestamp: t, lat, lon, accuracy: null, altitude: num(textOf(child(pt, 'ele'))), speed: null, heartRate: hr, cadence: cad })
      }
    }
  }
  if (dropped) warnings.push(`${dropped} track points without a position or time were skipped`)
  if (samples.length < 2) throw new ImportError('GPX needs at least two track points with timestamps')
  samples.sort((a, b) => a.timestamp - b.timestamp)
  return {
    format: 'gpx',
    name: textOf(child(trks[0], 'name')),
    sport: textOf(child(trks[0], 'type')),
    startedAt: samples[0].timestamp,
    samples,
    declared: {},
    warnings,
  }
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface GpxExportInput {
  name: string
  startedAt: number
  track: TrackPoint[]
}

/** GPX 1.1 with Garmin's TrackPointExtension for heart rate and cadence; one trkseg per recorded segment. */
export function exportGpx(run: GpxExportInput): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Runr" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">',
    `  <metadata><time>${new Date(run.startedAt).toISOString()}</time></metadata>`,
    '  <trk>',
    `    <name>${esc(run.name)}</name>`,
    '    <type>running</type>',
  ]
  let seg = -1
  for (const p of run.track) {
    if (p.seg !== seg) {
      if (seg !== -1) lines.push('    </trkseg>')
      lines.push('    <trkseg>')
      seg = p.seg
    }
    const ele = p.altitude === null ? '' : `<ele>${p.altitude.toFixed(1)}</ele>`
    const ext =
      p.heartRate !== null || p.cadence !== null
        ? `<extensions><gpxtpx:TrackPointExtension>${p.heartRate !== null ? `<gpxtpx:hr>${p.heartRate}</gpxtpx:hr>` : ''}${p.cadence !== null ? `<gpxtpx:cad>${p.cadence}</gpxtpx:cad>` : ''}</gpxtpx:TrackPointExtension></extensions>`
        : ''
    lines.push(`      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}<time>${new Date(p.timestamp).toISOString()}</time>${ext}</trkpt>`)
  }
  if (seg !== -1) lines.push('    </trkseg>')
  lines.push('  </trk>', '</gpx>', '')
  return lines.join('\n')
}
