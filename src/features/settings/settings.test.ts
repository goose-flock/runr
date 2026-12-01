// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { finishedFixture, setup } from '../../data/__tests__/helpers'
import { DEFAULT_SETTINGS } from '../../data/repo/settings'
import { confirmMatches, CUE_OPTIONS, cueModeLabel, deleteAllRuns, parseWeight, sampleVoicePlan, sampleWords, voiceIntro, weightHint } from './logic'

describe('weight for calories', () => {
  it('empty means the default, and says so', () => {
    expect(parseWeight('')).toEqual({ ok: true, kg: null })
    expect(parseWeight('  ')).toEqual({ ok: true, kg: null })
    expect(weightHint(null)).toContain('70 kg')
    expect(weightHint(82)).not.toContain('70')
  })

  it('a weight in kg, a comma is a point, one decimal', () => {
    expect(parseWeight('82')).toEqual({ ok: true, kg: 82 })
    expect(parseWeight('72,46')).toEqual({ ok: true, kg: 72.5 })
  })

  it('nonsense and out-of-range values are refused', () => {
    for (const t of ['abc', '-5', '12', '300', '70 kg']) {
      const r = parseWeight(t)
      expect(r.ok, t).toBe(false)
    }
  })
})

describe('settings through the repo', () => {
  it('every option of You and Voice is a valid setting value, and the defaults match the spec', async () => {
    const { repos } = await setup()
    expect(await repos.settings.all()).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toMatchObject({ units: 'km', autoPause: true, cueMode: 'km', keepScreenOn: false, privacyZoneM: 200, weightKg: null, reportToRepr: true, reportToNibbl: true })
    for (const o of CUE_OPTIONS) {
      await repos.settings.set('cueMode', o.value)
      expect(await repos.settings.get('cueMode')).toBe(o.value)
    }
    await repos.settings.set('privacyZoneM', 0)
    await repos.settings.set('weightKg', 82)
    await repos.settings.set('reportToRepr', false)
    const all = await repos.settings.all()
    expect([all.privacyZoneM, all.weightKg, all.reportToRepr]).toEqual([0, 82, false])
  })

  it('Speak has four cells: Every km, Every 5 min, Only alerts, Off', () => {
    expect(CUE_OPTIONS.map((o) => o.label)).toEqual(['Every km', 'Every 5 min', 'Only alerts', 'Off'])
    expect(cueModeLabel('time5')).toBe('Every 5 min')
  })
})

describe('Delete all runs', () => {
  it('needs DELETE typed exactly (spaces around are fine, case is not)', () => {
    expect(confirmMatches('DELETE')).toBe(true)
    expect(confirmMatches(' DELETE ')).toBe(true)
    expect(confirmMatches('delete')).toBe(false)
    expect(confirmMatches('DELET')).toBe(false)
    expect(confirmMatches('')).toBe(false)
  })

  it('removes every run, soft-deleted ones too, and keeps shoes and settings', async () => {
    const { db, repos } = await setup()
    const f = finishedFixture('steady-5k')
    const shoe = await repos.shoes.save({ name: 'Nimbus', startDistanceM: 50_000 })
    const { run } = await repos.runs.create({ finished: f, shoeId: shoe.id })
    await repos.runs.createManual({ startedAt: 1, distanceM: 1000, movingMs: 600_000 })
    await repos.runs.remove(run.id)
    await repos.settings.set('units', 'mi')
    await deleteAllRuns(db)
    expect(await repos.runs.list()).toEqual([])
    expect((await db.get<{ n: number }>('SELECT COUNT(*) n FROM run'))?.n).toBe(0)
    expect((await repos.shoes.list())[0].distanceM).toBe(50_000)
    expect(await repos.settings.get('units')).toBe('mi')
  })
})

describe('What runr says', () => {
  it('the sample plan is an easy 5 km (3 mi in miles)', () => {
    expect(sampleVoicePlan('km')).toEqual({ kind: 'easy', distanceM: 5000 })
    expect(sampleVoicePlan('mi').distanceM).toBe(4828)
  })

  it("the intro follows the mode", () => {
    expect(voiceIntro('An easy 5 km', 'km', 'km')).toBe('An easy 5 km, written out. Every kilometre: distance, time, average pace. It keeps talking with the screen off.')
    expect(voiceIntro('An easy 3 mi', 'mi', 'km')).toContain('Every mile:')
    expect(voiceIntro('An easy 5 km', 'km', 'time5')).toContain('Every five minutes')
    expect(voiceIntro('An easy 5 km', 'km', 'alerts')).toContain('Only the moments that matter')
    expect(voiceIntro('An easy 5 km', 'km', 'off')).toContain('Voice is off')
  })

  it('words for the plan: the sample reads "An easy 5 km", a Repr plan its own title', () => {
    expect(sampleWords('Easy 5 km', 'easy', false)).toBe('An easy 5 km')
    expect(sampleWords('Long 16 km', 'long', true)).toBe('Long 16 km')
  })
})
