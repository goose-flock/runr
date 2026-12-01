// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bindRunExercise, buildReprReport, buildRunCompletedEvent, decodeEvent, encodeEvent, EVENT_RUN_COMPLETED, REPORT_SOURCE, REPR_RUN_EXERCISE_ID, reprDeepLink, validateRunCompleted, type ReportableRun } from './reprReport'
import { setup, finishedFixture } from '../data/__tests__/helpers'

const base: ReportableRun = {
  id: 'run_abc',
  name: undefined,
  startedAt: Date.UTC(2026, 10, 6, 6, 45),
  elapsedMs: 1_700_000,
  movingMs: 1_650_000,
  distanceM: 5021.4,
  feel: undefined,
  rpe: undefined,
  notes: undefined,
  programDayId: undefined,
}

describe('buildReprReport', () => {
  it('is a run session: source runr, externalId = run id, one Run exercise, one set of distance and moving time', () => {
    const r = buildReprReport(base)
    expect(r).toEqual({
      source: 'runr',
      externalId: 'run_abc',
      name: 'Morning run',
      startedAt: base.startedAt,
      durationSec: 1700,
      exercises: [{ exerciseId: 'run', sets: [{ kind: 'work', distanceM: 5021, durationSec: 1650, note: '5.02 km' }] }],
    })
    expect(r?.source).toBe(REPORT_SOURCE)
    expect(r?.exercises[0].exerciseId).toBe(REPR_RUN_EXERCISE_ID)
  })
  it('carries what the runner told us: name, feel, rpe, notes, the program day', () => {
    const r = buildReprReport({ ...base, name: 'Long one', feel: 'too_hard', rpe: 8, notes: 'hot', programDayId: 'pd_9' })
    expect(r).toMatchObject({ name: 'Long one', feel: 'too_hard', notes: 'hot', programDayId: 'pd_9' })
    expect(r?.exercises[0].sets[0].rpe).toBe(8)
  })
  it('the set note carries pace, climb and heart rate from the summary', () => {
    const fin = finishedFixture('steady-5k')
    const r = buildReprReport({ ...base, distanceM: fin.summary.distanceM, movingMs: fin.summary.movingMs, summary: fin.summary })
    expect(r?.exercises[0].sets[0].note).toMatch(/^5\.0\d km · 5:\d\d\/km · \+\d+ m · 1\d\d bpm$/)
  })
  it('session duration never undercuts the set (elapsed >= moving)', () => {
    expect(buildReprReport({ ...base, elapsedMs: 1000 })?.durationSec).toBe(1650)
  })
  it('nothing to report for an empty run', () => {
    expect(buildReprReport({ ...base, distanceM: 0 })).toBeNull()
    expect(buildReprReport({ ...base, movingMs: 0 })).toBeNull()
  })
  it('is a pure function of the run: same input, same output (so a retry is the same report)', () => {
    expect(buildReprReport(base)).toEqual(buildReprReport({ ...base }))
  })
})

describe('run-completed event', () => {
  it('wraps the session with extras, splits in seconds, and the plan echoed back', () => {
    const fin = finishedFixture('steady-5k')
    const e = buildRunCompletedEvent({ ...base, summary: fin.summary, splits: fin.splits, plan: { distanceM: 5000, paceSecPerKm: 330 } }, 1234)
    expect(e?.type).toBe(EVENT_RUN_COMPLETED)
    expect(e?.v).toBe(1)
    expect(e?.issuedAt).toBe(1234)
    expect(e).toMatchObject({ id: 'runr:run:run_abc', source: 'runr' })
    expect(e?.run.splits).toHaveLength(fin.splits.length)
    expect(e?.run.splits[0]).toMatchObject({ index: 1, distanceM: 1000 })
    expect(e?.run.planned).toEqual({ distanceM: 5000, paceSecPerKm: 330 })
    expect(e?.run.elapsedSec).toBe(1700)
    expect(JSON.parse(JSON.stringify(e))).toEqual(e)
  })
  it('validates its own output and every field it checks fails with a reason', () => {
    const e = buildRunCompletedEvent(base, 1)
    expect(validateRunCompleted(e)).toEqual({ ok: true, event: e })
    const bad = JSON.parse(JSON.stringify(e)) as NonNullable<typeof e>
    bad.session.source = 'strava'
    bad.session.exercises[0].exerciseId = 'bench'
    bad.session.exercises[0].sets[0].distanceM = -1
    bad.session.exercises[0].sets[0].rpe = 11
    bad.run.id = 'other'
    const r = validateRunCompleted(bad)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.join(' | ')).toMatch(/source[\s\S]*exerciseId[\s\S]*distanceM[\s\S]*rpe[\s\S]*run\.id/)
    expect(validateRunCompleted(null).ok).toBe(false)
    expect(validateRunCompleted({ type: 'x' }).ok).toBe(false)
    expect(validateRunCompleted('str').ok).toBe(false)
  })
  it('deep link payload round-trips, including non-ASCII names', () => {
    const e = buildRunCompletedEvent({ ...base, name: 'Løpetur Ă – 走' }, 5)
    if (!e) throw new Error('no event')
    expect(decodeEvent(encodeEvent(e))).toEqual(e)
    const link = reprDeepLink(e)
    expect(link.startsWith('repr://runr/report?e=')).toBe(true)
    expect(link.split('?e=')[1]).not.toMatch(/[+/=]/)
    expect(link.length).toBeLessThan(2000)
    expect(decodeEvent('%%%not base64%%%')).toBeNull()
  })
  it('a long run with 42 splits stays under a deep-link-friendly 8 kB', () => {
    const splits = Array.from({ length: 43 }, (_, i) => ({ index: i + 1, distanceM: 1000, durationMs: 330_000, paceSecPerKm: 330, endMovingMs: (i + 1) * 330_000, endDistanceM: (i + 1) * 1000, partial: false }))
    const e = buildRunCompletedEvent({ ...base, splits }, 1)
    expect(reprDeepLink(e as NonNullable<typeof e>).length).toBeLessThan(8000)
  })
})

/**
 * The real contract: feed the report to Repr's own SessionRepo.importExternal (a read-only import from a Repr checkout).
 * Set REPR_DATA_DIR to the `src/data` folder of a Repr checkout to run it; skipped otherwise.
 */
const repr = process.env.REPR_DATA_DIR ? resolve(process.env.REPR_DATA_DIR) : ''
const reprPresent = repr !== '' && existsSync(join(repr, 'repo', 'session.ts'))
// eslint-disable-next-line no-console
if (!reprPresent) console.warn('SKIPPED: cross-repo contract test, REPR_DATA_DIR is not set to the src/data folder of a Repr checkout; drift from ExternalSessionInput is NOT being checked')
describe.skipIf(!reprPresent)("against Repr's SessionRepo.importExternal", () => {
  async function reprRepos() {
    const db = (await import(/* @vite-ignore */ join(repr, 'testDb.ts'))) as { openMemoryDb(): Promise<unknown> }
    const repos = (await import(/* @vite-ignore */ join(repr, 'repo', 'index.ts'))) as { createRepos(db: unknown, o?: unknown): any } // eslint-disable-line @typescript-eslint/no-explicit-any
    return repos.createRepos(await db.openMemoryDb())
  }
  /** The receiver: resolve the placeholder to Repr's own Run exercise (found by name, created once), then import. */
  async function receive(r: any, report: NonNullable<ReturnType<typeof buildReprReport>>) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const run = await r.exercises.createCustom({ name: 'Run', category: 'cardio', measurementType: 'distance_and_duration' })
    return r.sessions.importExternal(bindRunExercise(report, run.id))
  }
  const fin = finishedFixture('steady-5k')
  const report = (id: string, days: number) =>
    buildReprReport({ ...base, id, startedAt: base.startedAt - days * 86_400_000, distanceM: fin.summary.distanceM, movingMs: fin.summary.movingMs + days * 20_000, elapsedMs: fin.summary.elapsedMs, summary: fin.summary, feel: 'right', rpe: 6 }) as NonNullable<ReturnType<typeof buildReprReport>>

  it('imports as a completed run session with distance, duration and rpe', async () => {
    const r = await reprRepos()
    const { session, created } = await receive(r, report('run_1', 0))
    expect(created).toBe(true)
    expect(session.source).toBe('runr')
    expect(session.feel).toBe('right')
    expect(session.exercises).toHaveLength(1)
    expect(session.exercises[0].exerciseName).toBe('Run')
    expect(session.exercises[0].measurementType).toBe('distance_and_duration')
    const set = session.exercises[0].sets[0]
    expect(set.distanceM).toBe(Math.round(fin.summary.distanceM))
    expect(set.durationSec).toBe(Math.round(fin.summary.movingMs / 1000))
    expect(set.rpe).toBe(6)
    expect(session.completedAt).toBe(base.startedAt + Math.round(fin.summary.elapsedMs / 1000) * 1000)
  })
  it('is idempotent on the run id: reporting twice does not duplicate the session or the Run exercise', async () => {
    const r = await reprRepos()
    const a = await receive(r, report('run_1', 0))
    const b = await receive(r, report('run_1', 0))
    expect(b.created).toBe(false)
    expect(b.session.id).toBe(a.session.id)
    expect(await r.sessions.list()).toHaveLength(1)
    expect((await r.exercises.list({ search: 'run' })).filter((e: { name: string }) => e.name === 'Run')).toHaveLength(1)
  })
  it('a faster second run gets a pace PR from Repr (Repr derives it from the single set)', async () => {
    const r = await reprRepos()
    await receive(r, report('run_old', 7))
    const { session } = await receive(r, report('run_new', 0))
    expect(session.prs.map((p: { type: string }) => p.type)).toEqual(expect.arrayContaining(['pace']))
  })
  it('hooks onto a program day', async () => {
    const r = await reprRepos()
    const prog = await r.programs.save({ name: 'Base', weeks: [{ weekNumber: 1, days: [{ dayNumber: 1, type: 'run', run: { distanceM: 5000 } }] }] })
    const dayId = (await r.programs.get(prog.id)).weeks[0].days[0].id
    const { session } = await receive(r, { ...report('run_pd', 0), programDayId: dayId })
    expect(session.programDayId).toBe(dayId)
  })
  it('the alternative: Repr seeds a built-in exercise with the placeholder id and imports the report unchanged', async () => {
    const r = await reprRepos()
    await r.exercises.importCatalog([{ id: REPR_RUN_EXERCISE_ID, name: 'Run', category: 'cardio', measurementType: 'distance_and_duration', source: 'built-in' }])
    const { created } = await r.sessions.importExternal(report('run_seeded', 0))
    expect(created).toBe(true)
  })
  it('without either, Repr throws Unknown exercise: this is the dependency the docs name', async () => {
    const r = await reprRepos()
    await expect(r.sessions.importExternal(report('run_x', 0))).rejects.toThrow('Unknown exercise run')
  })
  it('bindRunExercise swaps only the placeholder and does not mutate the report', () => {
    const rep = report('run_b', 0)
    const bound = bindRunExercise(rep, 'ex_123')
    expect(bound.exercises[0].exerciseId).toBe('ex_123')
    expect(rep.exercises[0].exerciseId).toBe('run')
  })
})

describe('runr DB to report end to end', () => {
  it('a saved run produces the report, and marking it sent clears the queue', async () => {
    const { repos } = await setup()
    const { run } = await repos.runs.create({ finished: finishedFixture('tunnel'), feel: 'right', programDayId: 'pd_3' })
    const [pending] = await repos.runs.pendingReports()
    expect(pending.id).toBe(run.id)
    const full = await repos.runs.get(pending.id)
    const report = buildReprReport(full as NonNullable<typeof full>)
    expect(report).toMatchObject({ externalId: run.id, programDayId: 'pd_3', feel: 'right' })
    await repos.runs.setReportState(run.id, 'sent')
    expect(await repos.runs.pendingReports()).toEqual([])
  })
})
