// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { beforeEach, describe, expect, it } from 'vitest'
import { encodePayload, runPlannedId, type RunPlannedEvent } from '@goose/flock-events'
import { setup } from '../data/__tests__/helpers'
import { acceptPlan, readPlan, bindInbox, clearPendingPlan, consumePlan, getPending, isExpired, planDay, planForToday, programDayIdFor, PENDING_KEY, type PendingPlan } from './inboxCore'

const TZ = 120
const at = (y: number, m: number, d: number, h = 8) => Date.UTC(y, m - 1, d, h) - TZ * 60_000
const NOW = at(2026, 11, 21)

function ev(over: Partial<RunPlannedEvent> = {}): RunPlannedEvent {
  const ref = over.ref ?? 'coach:2026-11-21'
  return {
    v: 1,
    type: 'repr.run.planned',
    id: runPlannedId(ref),
    source: 'repr',
    issuedAt: NOW - 1000,
    ref,
    date: '2026-11-21',
    title: 'Easy run',
    reason: 'Easy the day before your 16 km long run.',
    plan: { kind: 'easy', durationSec: 1800, zone: 2, paceSecPerKm: [390, 420], distanceM: 5000 },
    week: [
      { date: '2026-11-21', kind: 'easy', distanceM: 5000 },
      { date: '2026-11-22', kind: 'long', distanceM: 16000 },
    ],
    ...over,
  }
}

let repos: Awaited<ReturnType<typeof setup>>['repos']
beforeEach(async () => {
  repos = (await setup()).repos
  bindInbox(repos)
  await clearPendingPlan()
})

describe('acceptPlan', () => {
  it('drops a plan whose run was already done (consumed ref), even when Repr sends it again', async () => {
    expect((await acceptPlan(repos, ev(), NOW, TZ)).ok).toBe(true)
    await consumePlan(repos, 'coach:2026-11-21')
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
    expect(getPending()).toBeNull()
    const again = await acceptPlan(repos, ev(), NOW, TZ)
    expect(again.ok).toBe(false)
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
  })

  it('stores a valid plan with its reason and week', async () => {
    const r = await acceptPlan(repos, ev(), NOW, TZ)
    expect(r.ok).toBe(true)
    const stored = await repos.local.get<PendingPlan | null>(PENDING_KEY, null)
    expect(stored?.event.reason).toBe('Easy the day before your 16 km long run.')
    expect(stored?.event.week).toHaveLength(2)
    expect(stored?.receivedAt).toBe(NOW)
    expect(getPending()?.event.ref).toBe('coach:2026-11-21')
  })

  it('takes the base64url text of a link as well as an object', async () => {
    const enc = encodePayload(ev())
    if (!enc.ok) throw new Error('encode')
    expect((await acceptPlan(repos, enc.payload, NOW, TZ)).ok).toBe(true)
  })

  it('drops garbage, a bad link and an invalid event without throwing', async () => {
    for (const input of [null, undefined, 42, 'not base64 at all!!', {}, { type: 'repr.run.planned' }]) {
      const r = await acceptPlan(repos, input, NOW, TZ)
      expect(r.ok).toBe(false)
    }
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
  })

  it('drops a reason over 140 characters', async () => {
    const r = await acceptPlan(repos, ev({ reason: 'x'.repeat(141) }), NOW, TZ)
    expect(r.ok).toBe(false)
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
  })

  it('drops an expired plan (its date has ended) and keeps one for today and later', async () => {
    expect((await acceptPlan(repos, ev({ date: '2026-11-20', week: undefined }), NOW, TZ)).ok).toBe(false)
    expect((await acceptPlan(repos, ev(), NOW, TZ)).ok).toBe(true)
    // the same instant is still the 21st in the device zone but the 22nd in a zone far east
    expect((await acceptPlan(repos, ev({ issuedAt: NOW }), at(2026, 11, 21, 23), TZ)).ok).toBe(true)
    expect((await acceptPlan(repos, ev({ issuedAt: NOW + 1 }), at(2026, 11, 22, 1), TZ)).ok).toBe(false)
  })

  it('drops a plan issued more than 24 hours after the clock, so a planted far-future plan cannot block real ones', async () => {
    const DAY = 86_400_000
    expect((await acceptPlan(repos, ev({ issuedAt: NOW + DAY }), NOW, TZ)).ok).toBe(true)
    await clearPendingPlan()
    const r = await acceptPlan(repos, ev({ issuedAt: NOW + DAY + 1 }), NOW, TZ)
    expect(r.ok).toBe(false)
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
    // a real Repr plan is still taken afterwards
    expect((await acceptPlan(repos, ev(), NOW, TZ)).ok).toBe(true)
  })

  it('drops a plan for a day more than 7 days after the local date, and keeps one exactly 7 days out', async () => {
    expect((await acceptPlan(repos, ev({ date: '2026-11-28', week: undefined }), NOW, TZ)).ok).toBe(true)
    await clearPendingPlan()
    const r = await acceptPlan(repos, ev({ date: '2026-11-29', week: undefined }), NOW, TZ)
    expect(r.ok).toBe(false)
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
  })

  it('a newer plan (by issuedAt) replaces the waiting one entirely; a day Repr removed disappears', async () => {
    await acceptPlan(repos, ev(), NOW, TZ)
    const newer = ev({ issuedAt: NOW, week: [{ date: '2026-11-21', kind: 'easy', distanceM: 5000 }] })
    expect((await acceptPlan(repos, newer, NOW, TZ)).ok).toBe(true)
    expect(getPending()?.event.week).toHaveLength(1)
    const stored = await repos.local.get<PendingPlan | null>(PENDING_KEY, null)
    expect(stored?.event.week).toHaveLength(1)
  })

  it('an older plan does not replace a newer one', async () => {
    await acceptPlan(repos, ev({ issuedAt: NOW }), NOW, TZ)
    const r = await acceptPlan(repos, ev({ issuedAt: NOW - 5000, reason: 'Older words.' }), NOW, TZ)
    expect(r.ok).toBe(false)
    expect(getPending()?.event.reason).toBe('Easy the day before your 16 km long run.')
  })

  it('no programDayId is kept for a coach reference; a real program day keeps its id', async () => {
    const coach = await acceptPlan(repos, ev({ programDayId: 'pd_9' }), NOW, TZ)
    expect(coach.ok && coach.plan.event.programDayId).toBeUndefined()
    expect(programDayIdFor(getPending())).toBeUndefined()
    const manual = await acceptPlan(repos, ev({ ref: 'program:pd_3', id: runPlannedId('program:pd_3'), programDayId: 'pd_3', issuedAt: NOW }), NOW, TZ)
    expect(manual.ok && manual.plan.event.programDayId).toBe('pd_3')
    expect(programDayIdFor(getPending())).toBe('pd_3')
  })

  it('keeps only the contract fields', async () => {
    const r = await acceptPlan(repos, { ...ev(), secret: 'x', plan: { ...ev().plan, extra: 1 } }, NOW, TZ)
    expect(r.ok).toBe(true)
    const stored = JSON.stringify(await repos.local.get(PENDING_KEY, null))
    expect(stored).not.toContain('secret')
    expect(stored).not.toContain('extra')
  })
})

describe('readPlan', () => {
  it('checks a plan without storing it', async () => {
    const r = readPlan(ev(), NOW, TZ)
    expect(r.ok && r.event.ref).toBe('coach:2026-11-21')
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
    expect(getPending()).toBeNull()
    expect(readPlan(ev({ issuedAt: NOW + 2 * 86_400_000 }), NOW, TZ).ok).toBe(false)
    expect(readPlan(ev({ date: '2026-12-30' }), NOW, TZ).ok).toBe(false)
  })
})

describe('the waiting plan', () => {
  it('clearPendingPlan removes it from memory and from local_kv', async () => {
    await acceptPlan(repos, ev(), NOW, TZ)
    await clearPendingPlan()
    expect(getPending()).toBeNull()
    expect(await repos.local.get(PENDING_KEY, null)).toBeNull()
  })

  it('after clearPendingPlan the home block has no plan to show', async () => {
    await acceptPlan(repos, ev(), NOW, TZ)
    expect(planDay(getPending(), NOW, TZ)).toBe('today')
    await clearPendingPlan()
    expect(planDay(getPending(), NOW, TZ)).toBe('none')
  })

  it('a stored plan that no longer validates is not trusted', async () => {
    await repos.local.set(PENDING_KEY, { event: { type: 'repr.run.planned' }, receivedAt: NOW })
    const fresh = (await setup()).repos
    await fresh.local.set(PENDING_KEY, { event: { type: 'repr.run.planned' }, receivedAt: NOW })
    bindInbox(fresh)
    await new Promise((r) => setTimeout(r, 20))
    expect(getPending()).toBeNull()
  })

  it('isExpired follows the device zone', async () => {
    const r = await acceptPlan(repos, ev(), NOW, TZ)
    if (!r.ok) throw new Error('accept')
    expect(isExpired(r.plan, NOW, TZ)).toBe(false)
    expect(isExpired(r.plan, at(2026, 11, 22, 0) + 60_000, TZ)).toBe(true)
  })
})

describe('planForToday and planDay', () => {
  const pending = (over: Partial<RunPlannedEvent> = {}): PendingPlan => ({ event: ev(over), receivedAt: NOW })

  it("maps a coach plan: range, kind, intervals, ref, Repr's title as the description", () => {
    const p = planForToday(pending({ plan: { kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 }, paceSecPerKm: [330, 345], zone: 4, durationSec: 2400 } }), NOW, TZ)
    expect(p).toEqual({
      ref: 'coach:2026-11-21',
      description: 'Easy run',
      kind: 'intervals',
      durationSec: 2400,
      zone: 4,
      paceRangeSecPerKm: [330, 345],
      intervals: { reps: 5, workSec: 240, restSec: 120 },
    })
  })

  it('carries the distance when there is one and never a programDayId', () => {
    const p = planForToday(pending({ programDayId: 'pd_9' }), NOW, TZ)
    expect(p?.distanceM).toBe(5000)
    expect(p?.ref).toBe('coach:2026-11-21')
    expect(p).not.toHaveProperty('programDayId')
  })

  it('a later date is NEXT: no plan for today, the slab is Just run', () => {
    const later = pending({ date: '2026-11-22', ref: 'coach:2026-11-22', id: runPlannedId('coach:2026-11-22') })
    expect(planForToday(later, NOW, TZ)).toBeNull()
    expect(planDay(later, NOW, TZ)).toBe('later')
  })

  it('none, today and expired', () => {
    expect(planForToday(null, NOW, TZ)).toBeNull()
    expect(planDay(null, NOW, TZ)).toBe('none')
    expect(planDay(pending(), NOW, TZ)).toBe('today')
    expect(planDay(pending(), at(2026, 11, 23), TZ)).toBe('expired')
    expect(planForToday(pending(), at(2026, 11, 23), TZ)).toBeNull()
  })
})
