// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { applyRemote, changedSince, makeCtx, SYNC_TABLES } from '../repo'
import { LATEST_VERSION, MIGRATIONS } from '../schema'
import { migrate } from '../db'
import { openMemoryDb } from '../testDb'
import { activityToFinished, exportGpx, importKey, parseGpx } from '../../import'
import { createRecorder, reduce } from '../../engine'
import { line } from '../../testing/helpers'
import { finishedFixture, fixture, setup } from './helpers'

describe('schema and db', () => {
  it('creates the five tables and sets user_version', async () => {
    const { db } = await setup()
    const tables = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")).map((r) => r.name)
    expect(tables).toEqual(['local_kv', 'recording', 'run', 'setting', 'shoe'])
    expect((await db.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(LATEST_VERSION)
  })
  it('migrate is idempotent', async () => {
    const db = await openMemoryDb()
    expect(await migrate(db)).toBe(MIGRATIONS.length)
    expect(await migrate(db)).toBe(MIGRATIONS.length)
  })
  it('every synced table has id, updated_at and deleted', async () => {
    const { db } = await setup()
    for (const t of SYNC_TABLES) {
      const cols = (await db.all<{ name: string }>(`PRAGMA table_info(${t})`)).map((c) => c.name)
      expect(cols).toEqual(expect.arrayContaining(['id', 'updated_at', 'deleted']))
    }
  })
  it('transactions roll back on error and nest', async () => {
    const { db } = await setup()
    await expect(
      db.transaction(async () => {
        await db.run("INSERT INTO setting (id, value, updated_at) VALUES ('a','1',1)")
        await db.transaction(async () => db.run("INSERT INTO setting (id, value, updated_at) VALUES ('b','2',1)"))
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(await db.all('SELECT * FROM setting')).toHaveLength(0)
  })
})

describe('runs', () => {
  it('saves a recorded run and reads it back with summary, splits and a lossless track', async () => {
    const r = await setup()
    const fin = finishedFixture('steady-5k')
    const { run, created } = await r.repos.runs.create({ finished: fin, name: 'Parkrun', feel: 'right', rpe: 6 })
    expect(created).toBe(true)
    expect(run).toMatchObject({ name: 'Parkrun', source: 'recorded', feel: 'right', rpe: 6, hasTrack: true, reportState: 'pending' })
    expect(run.distanceM).toBeCloseTo(fin.summary.distanceM, 6)
    expect(run.summary.bestEfforts.length).toBeGreaterThan(3)
    expect(run.splits).toHaveLength(fin.splits.length)
    const track = await r.repos.runs.track(run.id)
    expect(track).toHaveLength(fin.track.length)
    expect(track.at(-1)?.distanceM).toBeCloseTo(fin.track.at(-1)?.distanceM as number, 2)
  })

  it('the list never selects the samples column', async () => {
    const r = await setup()
    await r.repos.runs.create({ finished: finishedFixture('tunnel') })
    const row = (await r.repos.runs.list())[0] as unknown as Record<string, unknown>
    expect(row.samples).toBeUndefined()
    expect(row.summary).toBeUndefined()
    expect(row.hasTrack).toBe(true)
  })

  it('stores a 5 km run in about 20 kB of text', async () => {
    const r = await setup()
    const { run } = await r.repos.runs.create({ finished: finishedFixture('steady-5k') })
    const row = await r.db.get<{ samples: string }>('SELECT samples FROM run WHERE id=?', [run.id])
    expect((row?.samples ?? '').length).toBeLessThan(24_000)
  })

  it('import is idempotent on (source, externalId): the same GPX twice is one run', async () => {
    const r = await setup()
    const gpx = exportGpx({ name: 'x', startedAt: finishedFixture('steady-5k').summary.startedAt, track: finishedFixture('steady-5k').track })
    const a = parseGpx(gpx)
    const f = activityToFinished(a)
    const first = await r.repos.runs.create({ source: 'gpx', externalId: importKey(a, f), finished: f, name: a.name })
    const again = await r.repos.runs.create({ source: 'gpx', externalId: importKey(a, f), finished: f, name: a.name })
    expect(first.created).toBe(true)
    expect(again.created).toBe(false)
    expect(again.run.id).toBe(first.run.id)
    expect(await r.repos.runs.list()).toHaveLength(1)
    expect(first.run.reportState).toBe('none')
  })

  it('re-importing a file after deleting its run works (unique key ignores soft-deleted rows)', async () => {
    const r = await setup()
    const f = finishedFixture('steady-5k')
    const key = 'gpx:1700000000000'
    const first = await r.repos.runs.create({ source: 'gpx', externalId: key, finished: f })
    await r.repos.runs.remove(first.run.id)
    const again = await r.repos.runs.create({ source: 'gpx', externalId: key, finished: f })
    expect(again.created).toBe(true)
    expect(again.run.id).not.toBe(first.run.id)
  })

  it('a fresh device applies a pull in SYNC_TABLES order despite run.shoe_id foreign key', async () => {
    const a = await setup()
    const shoe = await a.repos.shoes.save({ name: 'Speedgoat' })
    await a.repos.runs.create({ finished: finishedFixture('steady-5k'), shoeId: shoe.id })
    const delta = await changedSince(makeCtx(a.db, { now: a.now }), 0)
    const b = await setup()
    const ctx = makeCtx(b.db, { now: b.now })
    for (const t of SYNC_TABLES) if (delta[t]) await applyRemote(ctx, t, delta[t])
    const runs = await b.repos.runs.list()
    expect(runs).toHaveLength(1)
    expect(runs[0].shoeId).toBe(shoe.id)
  })

  it('manual run: distance and time only, pace derived, no track', async () => {
    const r = await setup()
    const run = await r.repos.runs.createManual({ startedAt: 1_700_000_000_000, distanceM: 10_000, movingMs: 3_000_000, name: 'Treadmill' })
    expect(run.source).toBe('manual')
    expect(run.avgPaceSecPerKm).toBe(300)
    expect(run.hasTrack).toBe(false)
    expect(await r.repos.runs.track(run.id)).toEqual([])
    expect(run.reportState).toBe('none')
  })

  it('lists newest first, filters by shoe and window, pages with before', async () => {
    const r = await setup()
    const shoe = await r.repos.shoes.save({ name: 'Pegasus' })
    const mk = (d: number, shoeId?: string) => r.repos.runs.createManual({ startedAt: 1_700_000_000_000 + d * 86_400_000, distanceM: 5000, movingMs: 1_500_000, shoeId })
    await mk(0)
    await mk(1, shoe.id)
    await mk(2)
    await mk(3, shoe.id)
    const all = await r.repos.runs.list()
    expect(all.map((x) => x.startedAt)).toEqual([...all.map((x) => x.startedAt)].sort((a, b) => b - a))
    expect(await r.repos.runs.list({ shoeId: shoe.id })).toHaveLength(2)
    expect(await r.repos.runs.list({ limit: 2 })).toHaveLength(2)
    expect(await r.repos.runs.list({ before: all[1].startedAt })).toHaveLength(2)
    expect(await r.repos.runs.list({ since: all[1].startedAt })).toHaveLength(2)
  })

  it('update: notes, feel, shoe, name; unknown fields refuse; remove is soft and hides the run', async () => {
    const r = await setup()
    const run = await r.repos.runs.createManual({ startedAt: 1_700_000_000_000, distanceM: 5000, movingMs: 1_500_000 })
    await r.repos.runs.update(run.id, { notes: 'felt light', feel: 'too_easy', rpe: 4, name: 'Easy' })
    expect(await r.repos.runs.get(run.id)).toMatchObject({ notes: 'felt light', feel: 'too_easy', rpe: 4, name: 'Easy' })
    await expect(r.repos.runs.update(run.id, { bogus: 1 } as never)).rejects.toThrow('Unknown run field')
    await r.repos.runs.remove(run.id)
    expect(await r.repos.runs.get(run.id)).toBeNull()
    expect(await r.repos.runs.list()).toHaveLength(0)
    expect((await r.db.get<{ deleted: number }>('SELECT deleted FROM run WHERE id=?', [run.id]))?.deleted).toBe(1)
  })

  it('totals, loads for readiness and personal bests across runs', async () => {
    const r = await setup()
    await r.repos.runs.create({ finished: finishedFixture('steady-5k') })
    await r.repos.runs.create({ finished: finishedFixture('intervals') })
    await r.repos.runs.createManual({ startedAt: 1_000, distanceM: 21_000, movingMs: 7_000_000 })
    const tot = await r.repos.runs.totals()
    expect(tot.runs).toBe(3)
    expect(tot.distanceM).toBeGreaterThan(30_000)
    expect(await r.repos.runs.loads()).toHaveLength(3)
    const pb = await r.repos.runs.personalBests()
    expect(pb.longest?.distanceM).toBe(21_000)
    const k = pb.efforts.find((e) => e.distanceM === 1000)
    expect(k?.durationMs).toBeLessThan(270_000) // the interval reps beat the steady 5:25
    expect(pb.efforts.find((e) => e.distanceM === 5000)).toBeDefined()
  })

  it('tracks written by an unknown codec refuse to decode', async () => {
    const r = await setup()
    const run = await r.repos.runs.create({ finished: finishedFixture('tunnel') })
    await r.db.run("UPDATE run SET samples_codec='zz9' WHERE id=?", [run.run.id])
    await expect(r.repos.runs.track(run.run.id)).rejects.toThrow(/Unknown track codec/)
  })

  it('report state: pending list and marking sent', async () => {
    const r = await setup()
    const a = await r.repos.runs.create({ finished: finishedFixture('tunnel') })
    await r.repos.runs.createManual({ startedAt: 5, distanceM: 1000, movingMs: 300_000 })
    expect((await r.repos.runs.pendingReports()).map((x) => x.id)).toEqual([a.run.id])
    await r.repos.runs.setReportState(a.run.id, 'sent')
    expect(await r.repos.runs.pendingReports()).toEqual([])
    expect((await r.repos.runs.get(a.run.id))?.reportedAt).toBeGreaterThan(0)
  })
})

describe('shoes', () => {
  it('only one default; setting a new one clears the old', async () => {
    const { repos } = await setup()
    const a = await repos.shoes.save({ name: 'A', isDefault: true })
    const b = await repos.shoes.save({ name: 'B', isDefault: true })
    expect((await repos.shoes.get(a.id))?.isDefault).toBe(false)
    expect((await repos.shoes.defaultShoe())?.id).toBe(b.id)
    await repos.shoes.setDefault(a.id)
    expect((await repos.shoes.defaultShoe())?.id).toBe(a.id)
    await repos.shoes.setDefault(null)
    expect(await repos.shoes.defaultShoe()).toBeNull()
  })
  it('mileage = distance already on the shoe + assigned runs; status moves with it', async () => {
    const { repos } = await setup()
    const shoe = await repos.shoes.save({ name: 'Vomero', retireAfterM: 100_000, startDistanceM: 80_000 })
    expect((await repos.shoes.list())[0]).toMatchObject({ distanceM: 80_000, status: 'active', remainingM: 20_000, runCount: 0 })
    await repos.runs.createManual({ startedAt: 1, distanceM: 12_000, movingMs: 3_600_000, shoeId: shoe.id })
    expect((await repos.shoes.list())[0]).toMatchObject({ distanceM: 92_000, status: 'approaching', runCount: 1 })
    await repos.runs.createManual({ startedAt: 2, distanceM: 10_000, movingMs: 3_000_000, shoeId: shoe.id })
    expect((await repos.shoes.list())[0]).toMatchObject({ distanceM: 102_000, status: 'retire-now', remainingM: 0 })
  })
  it('retired shoes drop out of default, sort last and can come back; deleted runs stop counting', async () => {
    const { repos } = await setup()
    const a = await repos.shoes.save({ name: 'Old', isDefault: true })
    const b = await repos.shoes.save({ name: 'New' })
    const run = await repos.runs.createManual({ startedAt: 1, distanceM: 5000, movingMs: 1_500_000, shoeId: a.id })
    await repos.shoes.retire(a.id, 123)
    expect((await repos.shoes.list()).map((s) => s.name)).toEqual(['New', 'Old'])
    expect((await repos.shoes.list({ includeRetired: false })).map((s) => s.name)).toEqual(['New'])
    expect((await repos.shoes.get(a.id))?.isDefault).toBe(false)
    expect((await repos.shoes.list())[1].status).toBe('retired')
    await repos.shoes.unretire(a.id)
    await repos.runs.remove(run.id)
    expect((await repos.shoes.list()).find((s) => s.id === a.id)?.distanceM).toBe(0)
    await repos.shoes.setDefault(b.id)
    await repos.shoes.remove(b.id)
    expect(await repos.shoes.defaultShoe()).toBeNull()
  })
  it('save updates in place and keeps unspecified fields', async () => {
    const { repos } = await setup()
    const s = await repos.shoes.save({ name: 'X', nickname: 'Rocket', retireAfterM: 700_000 })
    const u = await repos.shoes.save({ id: s.id, name: 'X2' })
    expect(u).toMatchObject({ name: 'X2', nickname: 'Rocket', retireAfterM: 700_000 })
  })
})

describe('settings', () => {
  it('defaults, set, get, all, and unknown keys refuse', async () => {
    const { repos } = await setup()
    expect(await repos.settings.get('units')).toBe('km')
    await repos.settings.set('units', 'mi')
    await repos.settings.set('weightKg', 81.5)
    expect(await repos.settings.get('units')).toBe('mi')
    expect(await repos.settings.all()).toMatchObject({ units: 'mi', weightKg: 81.5, autoPause: true, reportToRepr: true })
    await expect(repos.settings.set('nope' as never, 1 as never)).rejects.toThrow('Unknown setting')
  })
})

describe('recording checkpoint', () => {
  it('saves and restores the recorder mid-run so the run continues after a kill', async () => {
    const { repos } = await setup()
    expect(await repos.recording.load()).toBeNull()
    const samples = line(200, 3)
    let s = reduce(createRecorder(), { type: 'start', at: samples[0].timestamp })
    for (const x of samples.slice(0, 100)) s = reduce(s, { type: 'sample', sample: x })
    await repos.recording.save(s, { programDayId: 'pd_1', plan: { distanceM: 5000 } })
    const loaded = await repos.recording.load()
    expect(loaded?.meta).toMatchObject({ programDayId: 'pd_1', plan: { distanceM: 5000 } })
    let r = loaded?.state as typeof s
    for (const x of samples.slice(100)) r = reduce(r, { type: 'sample', sample: x })
    let whole = s
    for (const x of samples.slice(100)) whole = reduce(whole, { type: 'sample', sample: x })
    expect(r).toEqual(whole)
    await repos.recording.clear()
    expect(await repos.recording.load()).toBeNull()
  })
  it('a checkpoint from a future schema is ignored rather than crashing the resume', async () => {
    const { repos, db } = await setup()
    await db.run("INSERT INTO recording (id, state, meta, updated_at) VALUES ('current', ?, '{}', 1)", [JSON.stringify({ v: 2 })])
    expect(await repos.recording.load()).toBeNull()
  })
})

describe('sync helpers', () => {
  it('changedSince lists changed rows from every synced table, soft-deleted included', async () => {
    const { repos, db, now } = await setup()
    const run = await repos.runs.createManual({ startedAt: 1, distanceM: 1000, movingMs: 300_000 })
    await repos.shoes.save({ name: 'S' })
    await repos.settings.set('units', 'mi')
    const cut = now()
    const ctx = makeCtx(db, { now })
    await repos.runs.remove(run.id)
    const delta = await changedSince(ctx, cut)
    expect(Object.keys(delta)).toEqual(['run'])
    expect(delta.run[0].deleted).toBe(1)
    expect(Object.keys(await changedSince(ctx, 0)).sort()).toEqual(['run', 'setting', 'shoe'])
  })
  it('a run row (with its base64 track) moves between two devices by applyRemote, last writer wins', async () => {
    const a = await setup(1_700_000_000_000)
    const b = await setup(1_800_000_000_000)
    const { run } = await a.repos.runs.create({ finished: finishedFixture('phone-sleeps') })
    const rows = await changedSince(makeCtx(a.db), 0, ['run'])
    expect(await applyRemote(makeCtx(b.db), 'run', JSON.parse(JSON.stringify(rows.run)))).toBe(1)
    const there = await b.repos.runs.get(run.id)
    expect(there?.distanceM).toBeCloseTo(run.distanceM, 6)
    expect(await b.repos.runs.track(run.id)).toHaveLength(run.summary.quality.acceptedFixes > 0 ? (await a.repos.runs.track(run.id)).length : 0)
    // an older copy does not overwrite a newer local edit
    await b.repos.runs.update(run.id, { notes: 'edited on b' })
    expect(await applyRemote(makeCtx(b.db), 'run', JSON.parse(JSON.stringify(rows.run)))).toBe(0)
    expect((await b.repos.runs.get(run.id))?.notes).toBe('edited on b')
  })
})

describe('whole flow', () => {
  it('record, save, read back, export, import elsewhere: the numbers hold', async () => {
    const r = await setup()
    const t = fixture('stop-and-go-city')
    const fin = finishedFixture('stop-and-go-city')
    const { run } = await r.repos.runs.create({ finished: fin })
    const gpx = exportGpx({ name: 'city', startedAt: run.startedAt, track: await r.repos.runs.track(run.id) })
    const back = activityToFinished(parseGpx(gpx))
    expect(Math.abs(back.summary.distanceM - run.distanceM) / run.distanceM).toBeLessThan(0.03)
    expect(t.truth.standMs).toBeGreaterThan(0)
  })
})
