// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { runPlanFromPlanned, validateRunCompleted, runPlannedId, type RunPlan, type RunPlannedEvent } from '@goose/flock-events'
import { finishedFixture, setup } from '../data/__tests__/helpers'
import { targetPlan } from '../features/target/plan'
import { buildRunCompletedEvent } from './reprReport'

const EVENT: RunPlannedEvent = {
  v: 1,
  type: 'repr.run.planned',
  id: runPlannedId('coach:2026-11-21'),
  source: 'repr',
  issuedAt: 1,
  ref: 'coach:2026-11-21',
  date: '2026-11-21',
  title: 'Easy run',
  reason: 'Easy the day before your 16 km long run.',
  plan: { kind: 'intervals', durationSec: 2400, zone: 4, paceSecPerKm: [330, 345], intervals: { reps: 5, workSec: 240, restSec: 120 }, distanceM: 8000 },
}

async function reported(plan: RunPlan | null, programDayId?: string) {
  const { repos } = await setup()
  const { run } = await repos.runs.create({ finished: finishedFixture('steady-5k'), plan, programDayId: programDayId ?? null })
  const full = (await repos.runs.get(run.id))!
  const event = buildRunCompletedEvent(full, 1_800_000_000_000, { tzOffsetMin: 120 })!
  return { event, run: full }
}

describe('what the report echoes in run.planned', () => {
  it("Repr's plan: ref, kind, zone, pace range and intervals come back as they went out", async () => {
    const plan = runPlanFromPlanned(EVENT)
    const { event } = await reported(plan)
    expect(event.run.planned).toEqual(plan)
    expect(event.run.planned).toMatchObject({ ref: 'coach:2026-11-21', kind: 'intervals', zone: 4, paceRangeSecPerKm: [330, 345], intervals: { reps: 5, workSec: 240, restSec: 120 } })
    expect(validateRunCompleted(event).ok).toBe(true)
  })

  it('an own target over a Repr plan: the target, with the ref and "Own target"', async () => {
    const own = targetPlan({ kind: 'distance', distanceM: 8000 }, runPlanFromPlanned(EVENT), [390, 420])
    const { event } = await reported(own)
    expect(event.run.planned).toEqual({ distanceM: 8000, paceRangeSecPerKm: [390, 420], ref: 'coach:2026-11-21', description: 'Own target' })
    expect(validateRunCompleted(event).ok).toBe(true)
  })

  it("the guard's alternative: the shortened plan with Repr's ref (kept as stored)", async () => {
    const shortened: RunPlan = { ...runPlanFromPlanned({ ...EVENT, plan: { kind: 'easy', distanceM: 5000 } }), distanceM: 3000 }
    const { event } = await reported(shortened)
    expect(event.run.planned).toMatchObject({ ref: 'coach:2026-11-21', kind: 'easy', distanceM: 3000 })
  })

  it('a run with no plan (Just run) has no planned echo', async () => {
    const { event } = await reported(null)
    expect(event.run).not.toHaveProperty('planned')
  })

  it('session.programDayId only for a real program day, never for a coach reference', async () => {
    const coach = await reported(runPlanFromPlanned(EVENT))
    expect(coach.event.session.programDayId).toBeUndefined()
    const manual = await reported({ ...runPlanFromPlanned({ ...EVENT, ref: 'program:pd_3', id: runPlannedId('program:pd_3') }) }, 'pd_3')
    expect(manual.event.session.programDayId).toBe('pd_3')
    expect(manual.event.run.planned?.ref).toBe('program:pd_3')
  })

  it('the event is flat: id, source and issuedAt, no sentAt, and no coordinates anywhere', async () => {
    const { event, run } = await reported(runPlanFromPlanned(EVENT))
    expect(event).toMatchObject({ v: 1, type: 'runr.run.completed', source: 'runr', issuedAt: 1_800_000_000_000 })
    expect(event.id).toBe(`runr:run:${run.id}`)
    expect(event).not.toHaveProperty('sentAt')
    const text = JSON.stringify(event)
    expect(text).not.toMatch(/"lat"|"lon"|latitude|longitude/i)
  })
})
