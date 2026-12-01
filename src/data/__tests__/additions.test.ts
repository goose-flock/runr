// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** The add-only data changes: migration 3 (local_kv), the local repo, restore, replaceFinished, the new plan fields,
 *  the `timed` source and the settings defaults. */
import { describe, expect, it } from 'vitest'
import { openNodeMemoryDb } from '@goose/data-core/node'
import { migrate as migrateWith } from '@goose/data-core'
import { LATEST_VERSION, MIGRATIONS } from '../schema'
import { DEFAULT_SETTINGS } from '../repo'
import { finishedFixture, setup } from './helpers'
import type { RunPlan } from '@goose/flock-events'

describe('migration 3: local_kv', () => {
  it('a fresh database has local_kv', async () => {
    const { db } = await setup()
    expect(LATEST_VERSION).toBeGreaterThanOrEqual(3)
    expect((await db.get<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(LATEST_VERSION)
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(local_kv)')).map((c) => c.name)
    expect(cols).toEqual(['id', 'value'])
  })

  it('a version 2 database migrates to 3 and keeps its rows', async () => {
    const db = await openNodeMemoryDb()
    expect(await migrateWith(db, MIGRATIONS.slice(0, 2))).toBe(2)
    expect(await db.all("SELECT name FROM sqlite_master WHERE name='local_kv'")).toHaveLength(0)
    await db.run("INSERT INTO setting (id, value, updated_at) VALUES ('units', '\"mi\"', 5)")
    expect(await migrateWith(db, MIGRATIONS)).toBe(LATEST_VERSION)
    expect(await db.all("SELECT name FROM sqlite_master WHERE name='local_kv'")).toHaveLength(1)
    expect(await db.get<{ value: string }>("SELECT value FROM setting WHERE id='units'")).toEqual({ value: '"mi"' })
  })

  it('local_kv is not a synced table: a backup never carries it', async () => {
    const { repos, db } = await setup()
    await repos.runs.createManual({ startedAt: 1, distanceM: 1000, movingMs: 300_000 })
    await repos.shoes.save({ name: 'S' })
    await repos.settings.set('units', 'mi')
    await repos.local.set('ui.welcomeSeen', true)
    const { changedSince, makeCtx } = await import('../repo')
    const rows = await changedSince(makeCtx(db), 0)
    expect(Object.keys(rows).sort()).toEqual(['run', 'setting', 'shoe'])
  })
})

describe('local repo', () => {
  it('round-trips JSON values and falls back', async () => {
    const { repos } = await setup()
    expect(await repos.local.get('ui.lastTarget', null)).toBeNull()
    await repos.local.set('ui.lastTarget', { kind: 'distance', distanceM: 8000 })
    expect(await repos.local.get('ui.lastTarget', null)).toEqual({ kind: 'distance', distanceM: 8000 })
    await repos.local.set('ui.lastTarget', { kind: 'time', durationSec: 1800 })
    expect(await repos.local.get('ui.lastTarget', null)).toEqual({ kind: 'time', durationSec: 1800 })
    await repos.local.set('ui.hero.intervals', 'time')
    expect(await repos.local.get<string | null>('ui.hero.intervals', null)).toBe('time')
    await repos.local.remove('ui.lastTarget')
    expect(await repos.local.get('ui.lastTarget', 'gone')).toBe('gone')
  })
  it('a bad JSON value reads as the fallback', async () => {
    const { repos, db } = await setup()
    await db.run("INSERT INTO local_kv (id, value) VALUES ('plan.pending', '{oops')")
    expect(await repos.local.get('plan.pending', 'fallback')).toBe('fallback')
  })
})

describe('restore and replaceFinished', () => {
  it('restore undoes a soft delete and stamps updated_at', async () => {
    const { repos } = await setup()
    const { run } = await repos.runs.create({ finished: finishedFixture('steady-5k'), name: 'Keep me' })
    await repos.runs.remove(run.id)
    expect(await repos.runs.get(run.id)).toBeNull()
    expect(await repos.runs.restore(run.id)).toBe(true)
    const back = await repos.runs.get(run.id)
    expect(back?.name).toBe('Keep me')
    expect((back?.updatedAt ?? 0) > run.updatedAt).toBe(true)
    // restoring a run that is not deleted does nothing
    expect(await repos.runs.restore(run.id)).toBe(false)
    expect(await repos.runs.restore('run_nope')).toBe(false)
  })

  it('restore refuses quietly when the same file was imported again meanwhile', async () => {
    const { repos } = await setup()
    const f = finishedFixture('steady-5k')
    const a = await repos.runs.create({ finished: f, source: 'gpx', externalId: 'k1' })
    await repos.runs.remove(a.run.id)
    const b = await repos.runs.create({ finished: f, source: 'gpx', externalId: 'k1' })
    expect(b.created).toBe(true)
    expect(await repos.runs.restore(a.run.id)).toBe(false)
  })

  it('replaceFinished rewrites summary and track and keeps feel, shoe, name, notes, plan and report state', async () => {
    const { repos } = await setup()
    const shoe = await repos.shoes.save({ name: 'Nimbus' })
    const plan: RunPlan = { kind: 'long', distanceM: 16000, ref: 'coach:2026-11-22' }
    const { run } = await repos.runs.create({ finished: finishedFixture('steady-5k'), name: 'Long run', feel: 'too_hard', shoeId: shoe.id, notes: 'hot', plan, reportState: 'pending' })
    await repos.runs.setReportState(run.id, 'sent')
    const shorter = finishedFixture('tunnel')
    await repos.runs.replaceFinished(run.id, shorter)
    const after = (await repos.runs.get(run.id))!
    expect(after.distanceM).toBeCloseTo(shorter.summary.distanceM, 6)
    expect(after.movingMs).toBe(shorter.summary.movingMs)
    expect(after.splits).toHaveLength(shorter.splits.length)
    expect(after.updatedAt > run.updatedAt).toBe(true)
    expect(after).toMatchObject({ name: 'Long run', feel: 'too_hard', shoeId: shoe.id, notes: 'hot', reportState: 'sent', plan })
    expect(await repos.runs.track(run.id)).toHaveLength(shorter.track.length)
  })
})

describe('plan fields and the timed source', () => {
  it('a run with the new plan fields round-trips through create and get', async () => {
    const { repos } = await setup()
    const plan: RunPlan = {
      description: 'Own target',
      ref: 'coach:2026-11-21',
      kind: 'intervals',
      zone: 4,
      paceRangeSecPerKm: [315, 330],
      intervals: { reps: 5, workSec: 240, restSec: 120 },
      distanceM: 7000,
      durationSec: 2400,
      paceSecPerKm: 322,
    }
    const { run } = await repos.runs.create({ finished: finishedFixture('steady-5k'), plan, programDayId: 'pd_3' })
    expect((await repos.runs.get(run.id))?.plan).toEqual(plan)
    expect((await repos.runs.get(run.id))?.programDayId).toBe('pd_3')
  })
  it('old rows without the new fields still read', async () => {
    const { repos, db } = await setup()
    const { run } = await repos.runs.create({ finished: finishedFixture('steady-5k'), plan: { description: 'Easy 5 km', distanceM: 5000, paceSecPerKm: 360 } })
    await db.run("UPDATE run SET plan = '{\"distanceM\":5000}' WHERE id=?", [run.id])
    expect((await repos.runs.get(run.id))?.plan).toEqual({ distanceM: 5000 })
    await db.run('UPDATE run SET plan = NULL WHERE id=?', [run.id])
    expect((await repos.runs.get(run.id))?.plan).toBeUndefined()
  })
  it('the recording meta carries a plan with the new fields', async () => {
    const { repos } = await setup()
    const { createRecorder } = await import('../../engine')
    const plan: RunPlan = { kind: 'easy', ref: 'coach:x', paceRangeSecPerKm: [340, 370], distanceM: 5000 }
    await repos.recording.save(createRecorder(), { plan, programDayId: 'pd_1' })
    expect((await repos.recording.load())?.meta).toMatchObject({ plan, programDayId: 'pd_1' })
  })
  it('a timed manual run with distance 0 saves, lists and totals', async () => {
    const { repos } = await setup()
    const run = await repos.runs.createManual({ source: 'timed', startedAt: 1_800_000_000_000, distanceM: 0, movingMs: 31 * 60_000 })
    expect(run).toMatchObject({ source: 'timed', distanceM: 0, movingMs: 31 * 60_000, hasTrack: false, reportState: 'none' })
    expect(run.avgPaceSecPerKm).toBeUndefined()
    const list = await repos.runs.list()
    expect(list.map((r) => r.source)).toEqual(['timed'])
    expect((await repos.runs.totals()).movingMs).toBe(31 * 60_000)
  })
  it('a manual run still defaults to source manual', async () => {
    const { repos } = await setup()
    const run = await repos.runs.createManual({ startedAt: 1_800_000_000_000, distanceM: 5000, movingMs: 1_800_000 })
    expect(run.source).toBe('manual')
  })
})

describe('settings defaults', () => {
  it('cueMode, cuePaceAlerts, keepScreenOn and privacyZoneM, and no audioCues', async () => {
    const { repos } = await setup()
    const all = await repos.settings.all()
    expect(all).toEqual(DEFAULT_SETTINGS)
    expect(all).toMatchObject({ cueMode: 'km', cuePaceAlerts: true, keepScreenOn: false, privacyZoneM: 200, reportToRepr: true, units: 'km', autoPause: true, weightKg: null })
    expect('audioCues' in all).toBe(false)
    await repos.settings.set('cueMode', 'time5')
    await repos.settings.set('privacyZoneM', 0)
    expect(await repos.settings.get('cueMode')).toBe('time5')
    expect(await repos.settings.get('privacyZoneM')).toBe(0)
  })
})

describe('migration 4: run.nibbl_state', () => {
  it('a fresh database has the column and the partial index, and a new run defaults to none', async () => {
    const { db, repos } = await setup()
    expect(LATEST_VERSION).toBe(4)
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(run)')).map((c) => c.name)
    expect(cols).toContain('nibbl_state')
    const idx = await db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name='run_nibbl'")
    expect(idx?.sql).toContain("WHERE nibbl_state = 'pending'")
    const run = await repos.runs.createManual({ startedAt: 1, distanceM: 1000, movingMs: 300_000 })
    expect(run.nibblState).toBe('none')
  })

  it('a version 3 database migrates to 4: existing runs stay none, so nothing old floods Nibbl', async () => {
    const db = await openNodeMemoryDb()
    expect(await migrateWith(db, MIGRATIONS.slice(0, 3))).toBe(3)
    await db.run("INSERT INTO run (id, name, source, started_at, ended_at, elapsed_ms, moving_ms, distance_m, summary, splits, report_state, updated_at) VALUES ('r1', NULL, 'recorded', 1, 2, 1, 1, 1000, '{}', '[]', 'pending', 5)")
    expect(await migrateWith(db, MIGRATIONS)).toBe(4)
    expect(await db.get<{ nibbl_state: string }>("SELECT nibbl_state FROM run WHERE id='r1'")).toEqual({ nibbl_state: 'none' })
    expect(await db.get<{ report_state: string }>("SELECT report_state FROM run WHERE id='r1'")).toEqual({ report_state: 'pending' })
  })
})
