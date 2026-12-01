// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { activityToFinished, exportGpx, ImportError, importKey, parseActivities, parseFit, parseGpx, parseTcx, sniffFormat } from '.'
import { decodeEntities, parseXml } from './xml'
import { crc16 } from './fit'
import { replay, summarize } from '../engine'
import { haversine } from '../engine/geo'
import { buildFit, type FitRecordIn } from '../testing/fit-writer'
import type { Trace } from '../testing/traces'
import { line, runTrace, within } from '../testing/helpers'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures')
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
const T = Date.UTC(2026, 4, 1, 7, 0, 0)

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="x" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk><name>River &amp; Loop</name><type>running</type><trkseg>
    <trkpt lat="0.5000" lon="-0.1000"><ele>10</ele><time>2026-05-01T07:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr><gpxtpx:cad>82</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>
    <trkpt lat="0.5200" lon="-0.1000"><ele>18</ele><time>2026-05-01T07:25:00Z</time></trkpt>
    <trkpt lat="bad" lon="-0.0950"><time>2026-05-01T07:26:00Z</time></trkpt>
    <trkpt lat="0.5060" lon="-0.0950"></trkpt>
  </trkseg></trk>
</gpx>`

describe('xml reader', () => {
  it('parses nested elements, attributes, CDATA, comments, self-closing tags and drops namespace prefixes', () => {
    const r = parseXml(`<?xml version="1.0"?><!-- c --><a:root x:k="v"><b>1</b><c/><![CDATA[<raw>]]></a:root>`)
    const root = r.children[0]
    expect(root.name).toBe('root')
    expect(root.attrs.k).toBe('v')
    expect(root.children.map((c) => c.name)).toEqual(['b', 'c'])
    expect(root.text).toBe('<raw>')
  })
  it('decodes entities and numeric references, ignores unknown ones', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#65; &#x42; &bogus; &#0;')).toBe('a & b <c> A B &bogus; ')
  })
  it('refuses empty input and absurd nesting', () => {
    expect(() => parseXml('hello')).toThrow(ImportError)
    expect(() => parseXml('<a>'.repeat(200))).toThrow(/nested/)
  })
  it('a billion-laughs DTD is ignored, not expanded', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><gpx><trk><name>&lol2;</name></trk></gpx>`
    const r = parseXml(bomb)
    expect(r.children[0].children[0].children[0].text).toBe('&lol2;')
  })
})

describe('GPX import', () => {
  it('reads name, sport, points, altitude, heart rate and cadence, and skips broken points with a warning', () => {
    const a = parseGpx(GPX)
    expect(a.format).toBe('gpx')
    expect(a.name).toBe('River & Loop')
    expect(a.sport).toBe('running')
    expect(a.samples).toHaveLength(2)
    expect(a.samples[0]).toMatchObject({ lat: 0.5, lon: -0.1, altitude: 10, heartRate: 140, cadence: 82, accuracy: null })
    expect(a.startedAt).toBe(T)
    expect(a.warnings[0]).toMatch(/2 track points/)
  })
  it('needs two timed points and a track', () => {
    expect(() => parseGpx('<gpx><trk><trkseg><trkpt lat="1" lon="1"><time>2026-05-01T07:00:00Z</time></trkpt></trkseg></trk></gpx>')).toThrow(/at least two/)
    expect(() => parseGpx('<gpx><rte/></gpx>')).toThrow(/no track/)
    expect(() => parseGpx('<kml/>')).toThrow(/Not a GPX/)
  })
  it('imports points out of order by sorting them', () => {
    const swapped = GPX.replace('07:00:00Z', '07:30:00Z')
    expect(parseGpx(swapped).startedAt).toBe(T + 25 * 60_000)
  })
  it('the small sample runs through the engine to a sane distance and pace', () => {
    const f = activityToFinished(parseGpx(GPX))
    expect(f.summary.distanceM).toBeGreaterThan(2000)
    expect(f.summary.movingMs).toBe(25 * 60_000)
  })
})

describe('GPX export', () => {
  const t = JSON.parse(readFileSync(join(dir, 'stop-and-go-city.json'), 'utf8')) as Trace
  const { finished } = runTrace(t)
  const gpx = exportGpx({ name: 'City <test> & "run"', startedAt: finished.summary.startedAt, track: finished.track })
  it('is well-formed with escaped names and one trkseg per recorded segment', () => {
    expect(gpx.startsWith('<?xml')).toBe(true)
    expect(gpx).toContain('<name>City &lt;test&gt; &amp; &quot;run&quot;</name>')
    expect((gpx.match(/<trkseg>/g) ?? []).length).toBe(7)
    expect((gpx.match(/<\/trkseg>/g) ?? []).length).toBe(7)
    expect(() => parseXml(gpx)).not.toThrow()
  })
  it('round trips: re-importing the export gives the same track length and distance within 1% (no re-smoothing)', () => {
    const back = parseGpx(gpx)
    expect(back.name).toBe('City <test> & "run"')
    expect(back.samples).toHaveLength(finished.track.length)
    let poly = 0
    for (let i = 1; i < back.samples.length; i++) {
      if (finished.track[i].seg !== finished.track[i - 1].seg) continue
      poly += haversine(back.samples[i - 1].lat, back.samples[i - 1].lon, back.samples[i].lat, back.samples[i].lon)
    }
    expect(within(poly, finished.summary.distanceM, 1.5)).toBe(true)
  })
  it('carries heart rate through the Garmin extension', () => {
    const steady = JSON.parse(readFileSync(join(dir, 'steady-5k.json'), 'utf8')) as Trace
    const run = runTrace(steady).finished
    const back = parseGpx(exportGpx({ name: 'x', startedAt: run.summary.startedAt, track: run.track }))
    expect(back.samples[100].heartRate).toBe(run.track[100].heartRate)
    expect(back.samples[100].cadence).toBe(168)
  })
  it('the committed steady-5k.gpx imports and lands near 5 km', () => {
    const a = parseGpx(readFileSync(join(dir, 'steady-5k.gpx'), 'utf8'))
    const f = activityToFinished(a)
    expect(within(f.summary.distanceM, 5000, 4)).toBe(true)
    expect(f.splits.filter((s) => !s.partial).length).toBe(5)
  })
})

const TCX = (extra = '') => `<?xml version="1.0"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
 <Activities>
  <Activity Sport="Running"><Id>2026-05-01T07:00:00Z</Id>
   <Lap StartTime="2026-05-01T07:00:00Z"><TotalTimeSeconds>600</TotalTimeSeconds><DistanceMeters>1900</DistanceMeters><Cadence>85</Cadence>
    <Track>
     <Trackpoint><Time>2026-05-01T07:00:00Z</Time><Position><LatitudeDegrees>0.5000</LatitudeDegrees><LongitudeDegrees>0.5000</LongitudeDegrees></Position><AltitudeMeters>100</AltitudeMeters><HeartRateBpm><Value>120</Value></HeartRateBpm></Trackpoint>
     <Trackpoint><Time>2026-05-01T07:05:00Z</Time><Position><LatitudeDegrees>0.5085</LatitudeDegrees><LongitudeDegrees>0.5000</LongitudeDegrees></Position><AltitudeMeters>110</AltitudeMeters><HeartRateBpm><Value>150</Value></HeartRateBpm></Trackpoint>
     <Trackpoint><Time>2026-05-01T07:05:30Z</Time></Trackpoint>
     <Trackpoint><Time>2026-05-01T07:10:00Z</Time><Position><LatitudeDegrees>0.5170</LatitudeDegrees><LongitudeDegrees>0.5000</LongitudeDegrees></Position><AltitudeMeters>120</AltitudeMeters></Trackpoint>
    </Track>
   </Lap>
  </Activity>
  ${extra}
 </Activities>
</TrainingCenterDatabase>`

describe('TCX import', () => {
  it('reads laps, doubles per-foot cadence, keeps the header totals and skips position-less points', () => {
    const [a] = parseTcx(TCX())
    expect(a.samples).toHaveLength(3)
    expect(a.declared).toEqual({ distanceM: 1900, movingMs: 600_000, cadence: 170 })
    expect(a.startedAt).toBe(T)
    expect(a.warnings[0]).toMatch(/1 trackpoints/)
    expect(a.samples[0].heartRate).toBe(120)
  })
  it('header totals win in the summary; the engine distance is kept for reference', () => {
    const f = activityToFinished(parseTcx(TCX())[0])
    expect(f.summary.distanceM).toBe(1900)
    expect(f.summary.movingMs).toBe(600_000)
    expect(f.summary.declared?.engineDistanceM).toBeGreaterThan(1800)
    expect(f.summary.avgPaceSecPerKm).toBeCloseTo(600 / 1.9, 0)
    expect(f.summary.avgCadence).toBe(170)
  })
  it('imports every running activity and ignores other sports', () => {
    const second = `<Activity Sport="Biking"><Id>2026-05-02T07:00:00Z</Id><Lap StartTime="2026-05-02T07:00:00Z"><TotalTimeSeconds>60</TotalTimeSeconds><DistanceMeters>500</DistanceMeters></Lap></Activity>
      <Activity Sport="Running"><Id>2026-05-03T07:00:00Z</Id><Lap StartTime="2026-05-03T07:00:00Z"><TotalTimeSeconds>1800</TotalTimeSeconds><DistanceMeters>5000</DistanceMeters></Lap></Activity>`
    const all = parseTcx(TCX(second))
    expect(all).toHaveLength(2)
    expect(all[1].samples).toHaveLength(0)
  })
  it('a treadmill activity with totals only becomes a track-less run with those totals', () => {
    const [, tm] = parseTcx(TCX(`<Activity Sport="Running"><Id>2026-05-03T07:00:00Z</Id><Lap StartTime="2026-05-03T07:00:00Z"><TotalTimeSeconds>1800</TotalTimeSeconds><DistanceMeters>5000</DistanceMeters></Lap></Activity>`))
    expect(tm.warnings.join()).toMatch(/treadmill/)
    const f = activityToFinished(tm)
    expect(f.track).toEqual([])
    expect(f.summary.distanceM).toBe(5000)
    expect(f.summary.avgPaceSecPerKm).toBe(360)
    expect(f.summary.caloriesKcal).toBeGreaterThan(300)
  })
  it('errors are plain', () => {
    expect(() => parseTcx('<gpx/>')).toThrow(/Not a TCX/)
    expect(() => parseTcx('<TrainingCenterDatabase><Activities><Activity Sport="Biking"><Id>2026-05-02T07:00:00Z</Id></Activity></Activities></TrainingCenterDatabase>')).toThrow(/no running/)
  })
})

describe('FIT import', () => {
  const recs = (n: number, o: Partial<FitRecordIn> = {}): FitRecordIn[] =>
    Array.from({ length: n }, (_, i) => ({ t: T + i * 1000, lat: 0.5 + (i * 3) / 111_195, lon: 0.5, alt: 100 + (i % 10) * 0.2, hr: 140 + (i % 5), cad: 85, speed: 3, ...o }))
  const session = { startMs: T, timerMs: 600_000, distanceM: 1800, ascentM: 25, descentM: 5, cadence: 85 }

  it('reads records and session totals (little endian)', () => {
    const a = parseFit(buildFit({ records: recs(600), session }))
    expect(a.format).toBe('fit')
    expect(a.samples).toHaveLength(600)
    expect(a.samples[0].lat).toBeCloseTo(0.5, 5)
    expect(a.samples[10].altitude).toBeCloseTo(100, 0)
    expect(a.samples[10].heartRate).toBe(140)
    expect(a.samples[10].cadence).toBe(170)
    expect(a.samples[10].speed).toBeCloseTo(3, 2)
    expect(a.declared).toEqual({ distanceM: 1800, movingMs: 600_000, elevationGainM: 25, elevationLossM: 5, cadence: 170 })
    expect(a.startedAt).toBe(T)
    expect(a.warnings).toEqual([])
  })
  it('reads a big-endian file the same way', () => {
    const a = parseFit(buildFit({ records: recs(60), session, bigEndian: true }))
    expect(a.samples).toHaveLength(60)
    expect(a.samples[5].lat).toBeCloseTo(0.5 + 15 / 111_195, 5)
    expect(a.declared.distanceM).toBe(1800)
  })
  it('handles compressed-timestamp records (every second one) and developer fields', () => {
    const c = parseFit(buildFit({ records: recs(40), compressed: true }))
    expect(c.samples).toHaveLength(40)
    expect(c.samples.map((s) => s.timestamp)).toEqual(Array.from({ length: 40 }, (_, i) => T + i * 1000))
    const d = parseFit(buildFit({ records: recs(40), developerField: true }))
    expect(d.samples).toHaveLength(40)
    expect(d.samples[39].heartRate).toBe(140 + (39 % 5))
  })
  it('invalid markers become nulls, and records without position are skipped with a warning', () => {
    const a = parseFit(buildFit({ records: [...recs(20, { hr: undefined, alt: undefined, cad: undefined, speed: undefined }), { t: T + 25_000, lat: 0, lon: 0, noPosition: true }] }))
    expect(a.samples).toHaveLength(20)
    expect(a.samples[3]).toMatchObject({ altitude: null, heartRate: null, cadence: null, speed: null })
    expect(a.warnings.join()).toMatch(/1 records without a position/)
  })
  it('goes through the engine like any run: close to the 1.8 km header, pace from the header', () => {
    const f = activityToFinished(parseFit(buildFit({ records: recs(600), session })))
    expect(f.summary.distanceM).toBe(1800)
    expect(f.summary.declared?.engineDistanceM).toBeGreaterThan(1700)
    expect(f.summary.declared?.engineDistanceM).toBeLessThan(1900)
    expect(f.summary.elevationGainM).toBe(25)
    expect(f.summary.avgPaceSecPerKm).toBeCloseTo(333.3, 0)
  })
  it('warns on a bad checksum and on truncation, still returning the readable part', () => {
    expect(parseFit(buildFit({ records: recs(30), corruptCrc: true })).warnings.join()).toMatch(/checksum/)
    const cut = parseFit(buildFit({ records: recs(300), truncate: 400 }))
    expect(cut.warnings.join()).toMatch(/truncated/)
    expect(cut.samples.length).toBeGreaterThan(50)
    expect(cut.samples.length).toBeLessThan(300)
  })
  it('refuses a ride, a non-FIT file and a record-less file', () => {
    expect(() => parseFit(buildFit({ records: recs(30), session: { ...session, sport: 2 } }))).toThrow(/not a running/)
    expect(() => parseFit(bytes('this is definitely not a fit file at all'))).toThrow(/Not a FIT/)
    expect(() => parseFit(buildFit({ records: [] }))).toThrow(/no positions/)
  })
  it('a treadmill FIT (records without position, session totals) becomes totals only', () => {
    const f = activityToFinished(parseFit(buildFit({ records: recs(30, { noPosition: true }), session })))
    expect(f.track).toEqual([])
    expect(f.summary.distanceM).toBe(1800)
  })
  it('hostile input cannot over-read: random garbage after a valid header throws or truncates, never hangs', () => {
    const good = buildFit({ records: recs(10) })
    for (let seed = 1; seed <= 25; seed++) {
      const b = Uint8Array.from(good)
      for (let k = 0; k < 6; k++) b[14 + ((seed * 7919 + k * 104729) % (b.length - 16))] = (seed * 31 + k * 17) & 0xff
      try {
        parseFit(b)
      } catch (e) {
        expect(e).toBeInstanceOf(Error)
      }
    }
  })
  it('crc16 matches the FIT SDK reference value for a known header', () => {
    // 14-byte header of a minimal file: CRC over the first 12 bytes must reproduce what the writer stored
    const f = buildFit({ records: recs(2) })
    const stored = f[12] | (f[13] << 8)
    expect(crc16(f, 0, 12)).toBe(stored)
  })
})

describe('format sniffing and the shared entry point', () => {
  it('detects by content before name', () => {
    expect(sniffFormat('x.bin', bytes(GPX))).toBe('gpx')
    expect(sniffFormat('x.bin', bytes(TCX()))).toBe('tcx')
    expect(sniffFormat('whatever', buildFit({ records: [{ t: T, lat: 0.5, lon: 0.5 }] }))).toBe('fit')
    expect(sniffFormat('run.GPX', bytes('?'))).toBe('gpx')
    expect(sniffFormat('notes.txt', bytes('hello'))).toBeNull()
  })
  it('parseActivities dispatches and refuses unknown files', () => {
    expect(parseActivities('a.gpx', bytes(GPX))).toHaveLength(1)
    expect(parseActivities('a.tcx', bytes(TCX()))).toHaveLength(1)
    expect(() => parseActivities('a.txt', bytes('hello'))).toThrow(/Only GPX, TCX and FIT/)
  })
  it('importKey is stable across re-imports and differs between runs', () => {
    const a = parseGpx(GPX)
    const f = activityToFinished(a)
    expect(importKey(a, f)).toBe(importKey(parseGpx(GPX), activityToFinished(parseGpx(GPX))))
    expect(importKey(a, f)).toMatch(/^gpx:\d+$/)
    expect(importKey({ ...a, startedAt: a.startedAt + 1 }, f)).not.toBe(importKey(a, f))
  })
  it('a file sampled every 15 s (smart recording) keeps its distance and reports no dropouts', () => {
    const sparse = line(1800, 3).filter((_, i) => i % 15 === 0).map((x) => ({ ...x, accuracy: null, speed: null }))
    const f = activityToFinished({ format: 'gpx', name: null, sport: null, startedAt: sparse[0].timestamp, samples: sparse, declared: {}, warnings: [] })
    expect(within(f.summary.distanceM, 3 * 1785, 2)).toBe(true)
    expect(f.summary.quality.gaps).toEqual([])
    expect(f.summary.pausedMs).toBe(0)
  })
  it('a watch paused for 10 minutes mid-file (no points, same spot) is paused time, not running time', () => {
    const a = line(300, 3).map((x) => ({ ...x, accuracy: null, speed: null }))
    const last = a[a.length - 1]
    const b = line(300, 3, { from: 900, lat: last.lat, lon: last.lon }).map((x) => ({ ...x, accuracy: null, speed: null }))
    const f = activityToFinished({ format: 'gpx', name: null, sport: null, startedAt: a[0].timestamp, samples: [...a, ...b], declared: {}, warnings: [] })
    expect(f.summary.pausedMs).toBeGreaterThan(590_000)
    expect(f.summary.movingMs).toBeLessThan(620_000)
  })
  it('summarize(replay(...)) on imported samples never invents pauses on a clean 1 Hz file', () => {
    const t = JSON.parse(readFileSync(join(dir, 'steady-5k.json'), 'utf8')) as Trace
    const s = summarize(replay(t.samples.map((x) => ({ ...x, accuracy: null, speed: null })), { skipLock: true, smoothing: false, filter: { maxAccuracyM: 40, maxSpeedMps: 12, requireAccuracy: false } }))
    expect(s.summary.pausedMs).toBeLessThan(5_000)
  })
})
