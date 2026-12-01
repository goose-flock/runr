// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { finishedFixture, setup } from '../../data/__tests__/helpers'
import { backupFileName, buildBackup, restoreBackup, restoreSummary } from './backup'

async function populated() {
  const s = await setup()
  const shoe = await s.repos.shoes.save({ name: 'Nimbus 26', retireAfterM: 800_000, isDefault: true })
  const f = finishedFixture('steady-5k')
  const a = await s.repos.runs.create({ finished: f, name: 'Evening run', shoeId: shoe.id, feel: 'right', notes: 'hot', plan: { ref: 'coach:2026-11-21', kind: 'easy', distanceM: 5000 } })
  const b = await s.repos.runs.createManual({ startedAt: 1_700_100_000_000, distanceM: 10_000, movingMs: 3_600_000, feel: 'too_hard' })
  await s.repos.settings.set('units', 'mi')
  await s.repos.settings.set('privacyZoneM', 0)
  return { ...s, shoe, a: a.run, b }
}

describe('backup', () => {
  it('round trip: runs, tracks, shoes and settings come back in a fresh database', async () => {
    const src = await populated()
    const backup = await buildBackup(src.db, 1_800_000_000_000)
    expect(backup).toMatchObject({ app: 'runr', type: 'run-data-backup', version: 2, createdAt: 1_800_000_000_000 })
    expect(Object.keys(backup.tables).sort()).toEqual(['run', 'setting', 'shoe'])

    const dst = await setup()
    const r = await restoreBackup(dst.db, JSON.stringify(backup))
    expect(r).toEqual({ ok: true, runs: 2, shoes: 1, settings: 2 })

    const runs = await dst.repos.runs.list()
    expect(runs.map((x) => x.id).sort()).toEqual([src.a.id, src.b.id].sort())
    const back = (await dst.repos.runs.get(src.a.id))!
    expect(back.name).toBe('Evening run')
    expect(back.feel).toBe('right')
    expect(back.notes).toBe('hot')
    expect(back.shoeId).toBe(src.shoe.id)
    expect(back.plan).toEqual({ ref: 'coach:2026-11-21', kind: 'easy', distanceM: 5000 })
    expect(back.distanceM).toBe(src.a.distanceM)
    expect((await dst.repos.runs.track(src.a.id)).length).toBe((await src.repos.runs.track(src.a.id)).length)
    expect((await dst.repos.shoes.get(src.shoe.id))?.isDefault).toBe(true)
    expect(await dst.repos.settings.get('units')).toBe('mi')
    expect(await dst.repos.settings.get('privacyZoneM')).toBe(0)
  })

  it('the local_kv table (the waiting plan, UI choices) is never in a backup', async () => {
    const src = await populated()
    await src.repos.local.set('plan.pending', { secret: 'x' })
    const text = JSON.stringify(await buildBackup(src.db, 1))
    expect(text).not.toContain('plan.pending')
    expect(text).not.toContain('local_kv')
  })

  it('restoring twice changes nothing (last writer wins)', async () => {
    const src = await populated()
    const text = JSON.stringify(await buildBackup(src.db, 1))
    const dst = await setup()
    await restoreBackup(dst.db, text)
    const again = await restoreBackup(dst.db, text)
    expect(again).toEqual({ ok: true, runs: 0, shoes: 0, settings: 0 })
    expect(restoreSummary(again as never)).toBe('Everything in this backup was already here.')
    expect(await dst.repos.runs.list()).toHaveLength(2)
  })

  it('a run deleted after the backup stays deleted if the backup is older', async () => {
    const src = await populated()
    const text = JSON.stringify(await buildBackup(src.db, 1))
    await src.repos.runs.remove(src.b.id)
    await restoreBackup(src.db, text)
    expect((await src.repos.runs.list()).map((r) => r.id)).toEqual([src.a.id])
  })

  it('refuses anything that is not a runr backup, and changes nothing', async () => {
    const { db, repos } = await setup()
    for (const text of ['not json', '[]', '{}', JSON.stringify({ app: 'repr', type: 'run-data-backup', version: 2, tables: {} }), JSON.stringify({ app: 'runr', type: 'run-data-backup', version: 1, tables: {} }), JSON.stringify({ app: 'runr', type: 'run-data-backup', version: 2, tables: { run: [], shoe: [] } })]) {
      const r = await restoreBackup(db, text)
      expect(r.ok, text).toBe(false)
    }
    expect(await repos.runs.list()).toEqual([])
  })

  it('a damaged row stops the whole restore: nothing is half applied', async () => {
    const src = await populated()
    const backup = await buildBackup(src.db, 1)
    const bad = JSON.parse(JSON.stringify(backup))
    bad.tables.run[1] = { ...bad.tables.run[1], not_a_column: 1 }
    const dst = await setup()
    const r = await restoreBackup(dst.db, JSON.stringify(bad))
    expect(r.ok).toBe(false)
    expect(await dst.repos.runs.list()).toEqual([])
    expect(await dst.repos.shoes.list()).toEqual([])
  })

  it('names the file by day', () => {
    expect(backupFileName(Date.UTC(2026, 10, 20, 23, 30), 120)).toBe('runr-backup-2026-11-21.json')
  })
})
