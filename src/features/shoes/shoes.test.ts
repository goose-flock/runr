// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { finishedFixture, setup } from '../../data/__tests__/helpers'
import { parseShoeForm, parseUnitM, retireFraction, shoeFigure, statusWord, unitText } from './logic'

describe('shoe status words', () => {
  it('ACTIVE, SOON, RETIRE, RETIRED', () => {
    expect(statusWord('active')).toBe('ACTIVE')
    expect(statusWord('approaching')).toBe('SOON')
    expect(statusWord('retire-now')).toBe('RETIRE')
    expect(statusWord('retired')).toBe('RETIRED')
  })

  it('come from the repo: 90 % is SOON, the distance is RETIRE, a retired pair is RETIRED', async () => {
    const { repos } = await setup()
    const f = finishedFixture('steady-5k')
    const shoe = await repos.shoes.save({ name: 'Nimbus 26', retireAfterM: 20_000, startDistanceM: 0 })
    expect((await repos.shoes.list())[0].status).toBe('active')
    await repos.runs.create({ finished: f, shoeId: shoe.id })
    await repos.runs.create({ finished: { ...f, summary: { ...f.summary, startedAt: f.summary.startedAt + 86_400_000 } }, shoeId: shoe.id, externalId: 'b', source: 'gpx' })
    await repos.runs.create({ finished: { ...f, summary: { ...f.summary, startedAt: f.summary.startedAt + 2 * 86_400_000 } }, shoeId: shoe.id, externalId: 'c', source: 'gpx' })
    const used = (await repos.shoes.list())[0]
    expect(used.distanceM).toBeGreaterThan(14_000)
    expect(statusWord(used.status)).toBe(used.distanceM / 20_000 >= 0.9 ? 'SOON' : 'ACTIVE')
    await repos.shoes.save({ id: shoe.id, name: 'Nimbus 26', retireAfterM: 10_000 })
    expect(statusWord((await repos.shoes.list())[0].status)).toBe('RETIRE')
    await repos.shoes.retire(shoe.id)
    expect(statusWord((await repos.shoes.list())[0].status)).toBe('RETIRED')
  })
})

describe('the line toward retirement', () => {
  it('a fraction clamped to 0..1; none without a retirement distance', () => {
    expect(retireFraction({ distanceM: 412_000, retireAfterM: 800_000 })).toBeCloseTo(0.515)
    expect(retireFraction({ distanceM: 900_000, retireAfterM: 800_000 })).toBe(1)
    expect(retireFraction({ distanceM: 0, retireAfterM: 800_000 })).toBe(0)
    expect(retireFraction({ distanceM: 100, retireAfterM: undefined })).toBeNull()
  })

  it('the figure is whole units', () => {
    expect(shoeFigure(412_300, 'km')).toBe('412')
    expect(shoeFigure(412_300, 'mi')).toBe('256')
  })
})

describe('the edit form', () => {
  const form = { name: ' Nimbus 26 ', nickname: '', retireAfter: '800', alreadyOn: '', isDefault: true }

  it('km become metres; empty optional fields are left out', () => {
    expect(parseShoeForm(form, 'km')).toEqual({ ok: true, value: { name: 'Nimbus 26', nickname: undefined, retireAfterM: 800_000, startDistanceM: 0, isDefault: true } })
  })

  it('miles become metres', () => {
    const r = parseShoeForm({ ...form, retireAfter: '500', alreadyOn: '12.5' }, 'mi')
    expect(r.ok && r.value.retireAfterM).toBe(804_672)
    expect(r.ok && r.value.startDistanceM).toBe(20_117)
  })

  it('a name is required, retire-after must be over 0, already-on must be a number', () => {
    const r = parseShoeForm({ ...form, name: '  ', retireAfter: '0', alreadyOn: 'lots' }, 'km')
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['alreadyOn', 'name', 'retireAfter'])
    expect(parseShoeForm({ ...form, retireAfter: '' }, 'km').ok).toBe(true)
  })

  it('text in and out', () => {
    expect(parseUnitM('7,5', 'km')).toBe(7500)
    expect(parseUnitM('', 'km')).toBeNull()
    expect(unitText(804_672, 'mi')).toBe('500')
    expect(unitText(undefined, 'km')).toBe('')
    expect(unitText(0, 'km', true)).toBe('')
    expect(unitText(412_340, 'km')).toBe('412.3')
  })

  it('saves through the repo: default pair, retire, unretire, delete', async () => {
    const { repos } = await setup()
    const a = await repos.shoes.save({ name: 'A', isDefault: true })
    const b = await repos.shoes.save({ name: 'B', isDefault: true })
    expect((await repos.shoes.defaultShoe())?.id).toBe(b.id)
    await repos.shoes.retire(b.id)
    expect(await repos.shoes.defaultShoe()).toBeNull()
    await repos.shoes.unretire(b.id)
    await repos.shoes.remove(a.id)
    expect((await repos.shoes.list()).map((s) => s.name)).toEqual(['B'])
  })
})
