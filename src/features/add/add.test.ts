// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { setup } from '../../data/__tests__/helpers'
import { exportGpx } from '../../import'
import { importFiles, importSummary, notRunning } from './importFiles'
import { parseDistanceM, parseDuration, parseLocal, parseManual, prefill, saveFigure } from './manual'

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures')
const TZ = 120
const NOW = Date.UTC(2026, 10, 22, 12, 0) - TZ * 60_000
const form = { date: '2026-11-22', time: '07:30', distance: '5.0', duration: '31:02' }

describe('enter by hand: validation', () => {
  it('a good entry', () => {
    const r = parseManual(form, 'km', TZ, NOW)
    expect(r).toEqual({ ok: true, value: { startedAt: Date.UTC(2026, 10, 22, 7, 30) - TZ * 60_000, distanceM: 5000, movingMs: 1_862_000, feel: null } })
  })

  it('distance must be over 0 and under 300 km', () => {
    for (const d of ['', '0', '0.0', '-3', 'abc', '5 km']) expect(parseManual({ ...form, distance: d }, 'km', TZ, NOW).ok, d).toBe(false)
    expect(parseManual({ ...form, distance: '300' }, 'km', TZ, NOW).ok).toBe(false)
    expect(parseManual({ ...form, distance: '299.9' }, 'km', TZ, NOW).ok).toBe(true)
    const r = parseManual({ ...form, distance: '0' }, 'km', TZ, NOW)
    expect(!r.ok && r.errors.distance).toBeTruthy()
  })

  it('a comma is a decimal point; miles are miles', () => {
    expect(parseDistanceM('7,5', 'km')).toBe(7500)
    expect(parseDistanceM('3.1', 'mi')).toBeCloseTo(4988.9, 0)
    expect(parseDistanceM('.5', 'km')).toBe(500)
  })

  it('time must be over 0', () => {
    for (const d of ['', '0', '0:00', '00:00:00', 'x', '1:2:3:4', '10:75']) expect(parseDuration(d), d).toBeNull()
    expect(parseManual({ ...form, duration: '0:00' }, 'km', TZ, NOW).ok).toBe(false)
  })

  it('time formats: m:ss, h:mm:ss and plain minutes', () => {
    expect(parseDuration('31:02')).toBe(1_862_000)
    expect(parseDuration('1:48:40')).toBe(6_520_000)
    expect(parseDuration('45')).toBe(2_700_000)
    expect(parseDuration(' 45.5 ')).toBe(2_730_000)
  })

  it('a date that does not exist, a bad time and the future are refused with a message for the field', () => {
    const bad = (over: Partial<typeof form>) => parseManual({ ...form, ...over }, 'km', TZ, NOW)
    const feb = bad({ date: '2026-02-31' })
    expect(!feb.ok && feb.errors.date).toBeTruthy()
    const nonsense = bad({ date: 'yesterday' })
    expect(!nonsense.ok && nonsense.errors.date).toBeTruthy()
    const badTime = bad({ time: '25:00' })
    expect(!badTime.ok && badTime.errors.time).toBeTruthy()
    const future = bad({ date: '2026-11-23' })
    expect(!future.ok && future.errors.time).toMatch(/hasn't happened/)
    expect(bad({ time: '14:00' }).ok).toBe(false) // later today than now (12:00)
  })

  it('several problems come back at once', () => {
    const r = parseManual({ date: 'x', time: '07:30', distance: '', duration: '' }, 'km', TZ, NOW)
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['date', 'distance', 'duration'])
  })

  it('the feel travels with the entry', () => {
    const r = parseManual({ ...form, feel: 'right' }, 'km', TZ, NOW)
    expect(r.ok && r.value.feel).toBe('right')
  })

  it('the form starts at now, in the device zone', () => {
    expect(prefill(NOW, TZ)).toEqual({ date: '2026-11-22', time: '12:00' })
    expect(parseLocal('2026-11-22', '12:00', TZ)).toBe(NOW)
  })

  it('the slab says what it saves', () => {
    expect(saveFigure('5', 'km')).toBe('Save run · 5.0 km')
    expect(saveFigure('', 'km')).toBe('Save run')
    expect(saveFigure('10,25', 'mi')).toBe('Save run · 10.3 mi')
  })
})

describe('import files', () => {
  const gpx = new Uint8Array(readFileSync(join(fixtures, 'steady-5k.gpx')))
  const asBytes = (s: string) => new TextEncoder().encode(s)

  it('imports a GPX and says so; the same file again is already here', async () => {
    const { repos } = await setup()
    const first = await importFiles(repos, [{ name: 'steady-5k.gpx', bytes: gpx }])
    expect(first).toEqual({ imported: 1, duplicates: 0, errors: [] })
    expect(importSummary(first)).toBe('1 run imported.')
    const again = await importFiles(repos, [{ name: 'steady-5k.gpx', bytes: gpx }])
    expect(again).toEqual({ imported: 0, duplicates: 1, errors: [] })
    expect(await repos.runs.list()).toHaveLength(1)
    const [row] = await repos.runs.list()
    expect(row.source).toBe('gpx')
    expect(row.reportState).toBe('none')
    expect(row.hasTrack).toBe(true)
  })

  it('several at once: 3 imported, 1 already here', async () => {
    const { repos } = await setup()
    const shifted = (min: number) => {
      const text = new TextDecoder().decode(gpx)
      // move every timestamp by whole days so each file is a different run
      return asBytes(text.replace(/<time>(\d{4}-\d{2}-)(\d{2})/g, (_m, p, d) => `<time>${p}${String(Number(d) - min).padStart(2, '0')}`))
    }
    const r = await importFiles(repos, [
      { name: 'a.gpx', bytes: gpx },
      { name: 'b.gpx', bytes: shifted(1) },
      { name: 'c.gpx', bytes: shifted(2) },
      { name: 'again.gpx', bytes: gpx },
    ])
    expect(r.imported).toBe(3)
    expect(r.duplicates).toBe(1)
    expect(importSummary(r)).toBe('3 runs imported, 1 was already here.')
  })

  it('one line per bad file, with its name when several were picked', async () => {
    const { repos } = await setup()
    const one = await importFiles(repos, [{ name: 'notes.txt', bytes: asBytes('hello') }])
    expect(one.errors).toEqual(['Only GPX, TCX and FIT files can be imported'])
    const many = await importFiles(repos, [
      { name: 'notes.txt', bytes: asBytes('hello') },
      { name: 'ok.gpx', bytes: gpx },
    ])
    expect(many.errors).toEqual(['notes.txt: Only GPX, TCX and FIT files can be imported'])
    expect(many.imported).toBe(1)
  })

  it('a GPX of another sport is refused by name', async () => {
    const { repos } = await setup()
    const text = new TextDecoder().decode(gpx).replace('<type>running</type>', '<type>cycling</type>')
    const r = await importFiles(repos, [{ name: 'ride.gpx', bytes: asBytes(text) }])
    expect(r.errors).toEqual(['Not a running activity: cycling'])
    expect(r.imported).toBe(0)
    expect(await repos.runs.list()).toEqual([])
    expect(notRunning('Running')).toBeNull()
    expect(notRunning('Trail Running')).toBeNull()
    expect(notRunning('Biking')).toBe('biking')
    expect(notRunning(null)).toBeNull()
  })

  it('a runr GPX export imports back as the same run', async () => {
    const { repos } = await setup()
    const first = await importFiles(repos, [{ name: 'a.gpx', bytes: gpx }])
    expect(first.imported).toBe(1)
    const [row] = await repos.runs.list()
    const exported = exportGpx({ name: 'Back again', startedAt: row.startedAt, track: await repos.runs.track(row.id) })
    const { repos: other } = await setup()
    const r = await importFiles(other, [{ name: 'back.gpx', bytes: asBytes(exported) }])
    expect(r.imported).toBe(1)
    const [row2] = await other.runs.list()
    expect(Math.abs(row2.distanceM - row.distanceM) / row.distanceM).toBeLessThan(0.02)
  })

  it('the summary words', () => {
    expect(importSummary({ imported: 2, duplicates: 0 })).toBe('2 runs imported.')
    expect(importSummary({ imported: 0, duplicates: 2 })).toBe('0 runs imported, 2 were already here.')
    expect(importSummary({ imported: 0, duplicates: 0 })).toBe('')
  })
})
