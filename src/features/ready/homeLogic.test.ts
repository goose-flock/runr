// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunPlan, RunPlannedEvent } from '@goose/flock-events'
import { advanceHomeLock, agoText, gapText, gpsLine, homePills, homeSlab, homeState, INITIAL_HOME_LOCK, localDate, planBlock, programDayFor } from './homeLogic'

const event = (o: Partial<RunPlannedEvent> = {}): RunPlannedEvent => ({
  v: 1,
  type: 'repr.run.planned',
  id: 'repr:run-plan:coach:2026-11-21',
  source: 'repr',
  issuedAt: 1,
  ref: 'coach:2026-11-21',
  date: '2026-11-21',
  title: 'Easy run',
  reason: 'Easy the day before your 16 km long run.',
  plan: { kind: 'easy', durationSec: 1800, distanceM: 5000 },
  ...o,
})

const SAT_8AM = Date.UTC(2026, 10, 21, 8, 0, 0)

describe('homeState priority: resume > location states > first launch > plan', () => {
  const base = { interrupted: false, access: 'granted' as const, hasRuns: true, welcomeSeen: true }
  it('resume beats everything', () => {
    expect(homeState({ ...base, interrupted: true, access: 'denied', hasRuns: false, welcomeSeen: false })).toBe('resume')
  })
  it('location states beat the first launch', () => {
    expect(homeState({ ...base, access: 'denied', hasRuns: false, welcomeSeen: false })).toBe('permission')
    expect(homeState({ ...base, access: 'blocked' })).toBe('permission')
    expect(homeState({ ...base, access: 'services_off', hasRuns: false, welcomeSeen: false })).toBe('phone_off')
  })
  it('the first launch: no runs and the welcome not seen', () => {
    expect(homeState({ ...base, hasRuns: false, welcomeSeen: false, access: 'undetermined' })).toBe('first')
    expect(homeState({ ...base, hasRuns: false, welcomeSeen: true })).toBe('week')
    expect(homeState({ ...base, hasRuns: true, welcomeSeen: false })).toBe('week')
  })
  it('permission not asked yet is the normal home; the web has no location states', () => {
    expect(homeState({ ...base, access: 'undetermined' })).toBe('week')
    expect(homeState({ ...base, access: 'unsupported' })).toBe('week')
  })
})

describe('planBlock', () => {
  const today: RunPlan = { kind: 'easy', distanceM: 5000, ref: 'coach:2026-11-21' }
  it('today: the title and Repr\'s reason verbatim', () => {
    const b = planBlock({ event: event() }, today, SAT_8AM, 0, 'km')
    expect(b).toEqual({ kind: 'today', plan: today, title: 'Easy 5 km', reason: 'Easy the day before your 16 km long run.', programDayId: undefined })
  })
  it('no reason sent: the reason is absent', () => {
    const b = planBlock({ event: event({ reason: undefined }) }, today, SAT_8AM, 0, 'km')
    expect(b.kind === 'today' && b.reason).toBeNull()
  })
  it('a later day is NEXT, with its day and no slab plan', () => {
    const b = planBlock({ event: event({ date: '2026-11-22', ref: 'coach:2026-11-22', plan: { kind: 'long', distanceM: 16000 }, reason: 'Your long run.' }) }, null, SAT_8AM, 0, 'km')
    expect(b).toMatchObject({ kind: 'next', title: 'Long 16 km', label: 'NEXT · SUN 22 NOV · FROM REPR', reason: 'Your long run.' })
    expect(b.kind === 'next' && b.plan.ref).toBe('coach:2026-11-22')
    expect(homeSlab('week', 'granted', b).figure).toBe('Just run')
  })
  it('an expired plan (its day has ended) or none is "none"', () => {
    expect(planBlock({ event: event({ date: '2026-11-19' }) }, null, SAT_8AM, 0, 'km')).toEqual({ kind: 'none' })
    expect(planBlock(null, null, SAT_8AM, 0, 'km')).toEqual({ kind: 'none' })
  })
  it('"later" is judged in the device zone', () => {
    // 22:30 UTC on Sat 21 Nov is already Sun 22 Nov at UTC+2: a plan for the 22nd is today there, but planForToday decides that; here it is not "next"
    const late = Date.UTC(2026, 10, 21, 22, 30)
    expect(localDate(late, 0)).toBe('2026-11-21')
    expect(localDate(late, 120)).toBe('2026-11-22')
    expect(planBlock({ event: event({ date: '2026-11-22' }) }, null, late, 120, 'km')).toEqual({ kind: 'none' })
    expect(planBlock({ event: event({ date: '2026-11-22' }) }, null, late, 0, 'km').kind).toBe('next')
  })
  it('miles in the title', () => {
    expect(planBlock({ event: event() }, today, SAT_8AM, 0, 'mi')).toMatchObject({ title: 'Easy 3.1 mi' })
  })
  it('programDayId only for a manual program day, never for a coach reference', () => {
    expect(programDayFor(event({ programDayId: 'pd_3', ref: 'coach:2026-11-21' }))).toBeUndefined()
    expect(programDayFor(event({ programDayId: 'pd_3', ref: 'program:pd_3' }))).toBe('pd_3')
    expect(programDayFor(event())).toBeUndefined()
  })
})

describe('gpsLine', () => {
  it('the four dots', () => {
    expect(gpsLine('week', true, 6)).toEqual({ dot: 'live', label: 'GPS READY' })
    expect(gpsLine('week', false, 18.4)).toEqual({ dot: 'ring', label: 'LOCKING GPS · ±18 M' })
    expect(gpsLine('week', false, null)).toEqual({ dot: 'hollow', label: 'NO GPS YET' })
    expect(gpsLine('permission', false, null)).toEqual({ dot: 'red', label: "CAN'T RECORD YET" })
    expect(gpsLine('phone_off', true, 5)).toEqual({ dot: 'red', label: "CAN'T RECORD YET" })
  })
  it('none on the first launch and on Resume', () => {
    expect(gpsLine('first', false, null)).toBeNull()
    expect(gpsLine('resume', false, null)).toBeNull()
  })
  it('home becomes ready after three fixes of 20 m or better that sit together', () => {
    let s = INITIAL_HOME_LOCK
    const fix = (t: number, acc: number) => ({ timestamp: t, coords: { latitude: 45, longitude: 25, accuracy: acc, altitude: null, speed: null } })
    let r = advanceHomeLock(s, fix(1000, 30))
    expect(r.ready).toBe(false)
    expect(r.accuracyM).toBe(30)
    s = r.state
    for (const [t, acc] of [[2000, 12], [3000, 10], [4000, 9]] as const) {
      r = advanceHomeLock(s, fix(t, acc))
      s = r.state
    }
    expect(r.ready).toBe(true)
  })
})

describe('slab and pills per state', () => {
  const none = { kind: 'none' } as const
  it('the slab of each state', () => {
    expect(homeSlab('week', 'granted', none)).toEqual({ label: 'STARTS THE RUN', figure: 'Just run', action: 'start' })
    expect(homeSlab('week', 'granted', { kind: 'today', plan: {}, title: 'Easy 5 km', reason: null, programDayId: undefined })).toMatchObject({ figure: 'Easy 5 km' })
    expect(homeSlab('first', 'undetermined', none)).toEqual({ label: 'ASKS FOR LOCATION, THEN RECORDS', figure: 'Start', action: 'start' })
    expect(homeSlab('permission', 'denied', none)).toEqual({ label: 'ASKS FOR LOCATION', figure: 'Allow location', action: 'allow_location' })
    expect(homeSlab('permission', 'blocked', none)).toEqual({ label: "OPENS RUNR'S SETTINGS", figure: 'Allow location', action: 'open_app_settings' })
    expect(homeSlab('phone_off', 'services_off', none)).toEqual({ label: "OPENS THE PHONE'S LOCATION SETTINGS", figure: 'Turn on location', action: 'turn_on_location' })
    expect(homeSlab('resume', 'granted', none, '3.24 KM')).toEqual({ label: 'CARRIES ON FROM 3.24 KM', figure: 'Resume run', action: 'resume' })
  })
  it('the pills of each state', () => {
    expect(homePills('week', false)).toEqual(['target'])
    expect(homePills('week', true)).toEqual(['alternative', 'target'])
    expect(homePills('first', false)).toEqual(['target'])
    expect(homePills('permission', false)).toEqual(['time_only'])
    expect(homePills('phone_off', false)).toEqual([])
    expect(homePills('resume', false)).toEqual(['save', 'discard'])
  })
})

describe('resume wording', () => {
  it('ago and gap', () => {
    expect(agoText(11 * 60_000)).toBe('11 MIN AGO')
    expect(agoText(125 * 60_000)).toBe('2 H 5 MIN AGO')
    expect(agoText(10_000)).toBe('JUST NOW')
    expect(gapText(11 * 60_000)).toBe('11 minutes')
    expect(gapText(40_000)).toBe('1 minute')
    expect(gapText(61 * 60_000)).toBe('1 hour 1 minute')
  })
})
