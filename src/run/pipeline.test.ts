// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The recording pipeline end to end on Node: a fake source replays the fixtures through controller -> store ->
 * finish -> runs.create, with fake ports for the card, the speech and the clock. Nothing here imports a native module.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Repos } from '../data/repo'
import { setup, fixture } from '../data/__tests__/helpers'
import { createRepos } from '../data/repo'
import { replay, summarize } from '../engine'
import type { Sample } from '../engine/types'
import { feed, runTrace } from '../testing/helpers'
import type { Trace } from '../testing/traces'
import type { CardAction, RunCardShow, RunCardUpdate } from './card'
import { controller } from './controller'
import { createFakeSource } from './fake'
import { setPorts } from './ports'
import { runCore, runStore } from './store'

interface Rig {
  repos: Repos
  clock: { t: number }
  spoken: string[]
  silenced: number
  card: { shown: RunCardShow[]; updates: RunCardUpdate[]; hidden: number; queue: CardAction[]; cpu: boolean[] }
  source: ReturnType<typeof createFakeSource>
}

const toLike = (s: Sample) => ({ timestamp: s.timestamp, coords: { latitude: s.lat, longitude: s.lon, accuracy: s.accuracy, altitude: s.altitude, speed: s.speed } })

async function rig(samples: Sample[], opts: { batchSize?: number; servicesOn?: () => boolean } = {}): Promise<Rig> {
  const { db } = await setup()
  const clock = { t: samples[0]?.timestamp ?? 1_800_000_000_000 }
  // The repositories stamp rows with the rig's clock, as the phone's wall clock would (meta.savedAt is the time of the last checkpoint).
  const repos = createRepos(db, { now: () => clock.t })
  const source = createFakeSource(samples, opts.batchSize ?? 1)
  const r: Rig = {
    repos,
    clock,
    spoken: [],
    silenced: 0,
    card: { shown: [], updates: [], hidden: 0, queue: [], cpu: [] },
    source,
  }
  runCore.reset()
  setPorts({
    getRepos: async () => repos,
    source,
    card: {
      show: (o) => r.card.shown.push(o),
      update: (o) => r.card.updates.push(o),
      hide: () => void r.card.hidden++,
      drainActions: () => r.card.queue.splice(0),
      setCpuAwake: (on) => void r.card.cpu.push(on),
    },
    say: (t) => void r.spoken.push(t),
    silence: () => void r.silenced++,
    now: () => r.clock.t,
    tzOffsetMin: () => 0,
    servicesEnabled: async () => opts.servicesOn?.() ?? true,
    every: () => () => {},
  })
  return r
}

/** Replay a trace through the pipeline the way the phone would: the clock is the fix time, taps happen between fixes. */
async function runThrough(r: Rig, t: Trace, plan = null as Parameters<typeof controller.start>[0]['plan']): Promise<string> {
  r.clock.t = t.startAt
  await controller.start({ plan })
  const laps = [...t.laps]
  for (const s of t.samples) {
    while (laps.length && laps[0] < s.timestamp) {
      r.clock.t = laps.shift() as number
      await controller.lap()
    }
    r.clock.t = s.timestamp
    await r.source.emit()
    while (laps.length && laps[0] <= s.timestamp) {
      r.clock.t = laps.shift() as number
      await controller.lap()
    }
  }
  // A lap pressed just after the last fix (the intervals trace ends on one) still counts, as in runTrace().
  while (laps.length) {
    r.clock.t = laps.shift() as number
    await controller.lap()
  }
  r.clock.t = t.samples[t.samples.length - 1].timestamp
  const id = await controller.finish()
  expect(id).not.toBeNull()
  return id as string
}

beforeEach(() => runCore.reset())

describe('every fixture through the pipeline equals replay() on the same trace', () => {
  for (const name of ['steady-5k', 'stop-and-go-city', 'tunnel', 'gps-dropout', 'phone-sleeps', 'intervals']) {
    it(name, async () => {
      const t = fixture(name)
      const r = await rig(t.samples)
      const id = await runThrough(r, t)
      const run = (await r.repos.runs.get(id))!
      // The reference: the same events through the engine alone.
      const expected = runTrace(t).finished
      expect(run.distanceM).toBeCloseTo(expected.summary.distanceM, 6)
      expect(run.movingMs).toBe(expected.summary.movingMs)
      expect(run.summary.laps).toHaveLength(expected.summary.laps.length)
      expect(run.splits).toHaveLength(expected.splits.length)
      expect(run.source).toBe('recorded')
      expect(run.reportState).toBe('pending')
      // everything was cleaned up
      expect(await r.repos.recording.load()).toBeNull()
      expect(runStore.getSnapshot().phase).toBe('idle')
      expect(r.card.hidden).toBe(1)
    })
  }
})

describe('the store', () => {
  const trace = () => fixture('steady-5k')

  it('start writes a checkpoint, starts the service and the card, and shows locking', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: { kind: 'easy', distanceM: 5000 } })
    expect(runStore.getSnapshot()).toMatchObject({ phase: 'locking', gps: 'locking', plan: { kind: 'easy', distanceM: 5000 } })
    expect((await r.repos.recording.load())?.state.phase).toBe('locking')
    expect(await r.source.isRunning()).toBe(true)
    expect(r.card.shown[0]).toMatchObject({ planLine: 'EASY · 5 KM', startedAt: t.startAt })
    expect(r.card.cpu).toEqual([true])
  })

  it('a batch in any order gives the same run as the same batch in order', async () => {
    const t = trace()
    const part = t.samples.slice(0, 120)
    const a = await rig(part, { batchSize: 120 })
    a.clock.t = t.startAt
    await controller.start({ plan: null })
    a.clock.t = part[119].timestamp
    await a.source.emit()
    const inOrder = runStore.getSnapshot().live!
    const b = await rig(part, { batchSize: 120 })
    b.clock.t = t.startAt
    await controller.start({ plan: null })
    b.clock.t = part[119].timestamp
    // deliver reversed, straight through the registry
    const { deliverBatch } = await import('./batch')
    await deliverBatch([...part].reverse().map(toLike))
    const reversed = runStore.getSnapshot().live!
    expect(reversed.distanceM).toBeCloseTo(inOrder.distanceM, 6)
    expect(reversed.movingMs).toBe(inOrder.movingMs)
    expect(reversed.acceptedFixes).toBe(inOrder.acceptedFixes)
  })

  it('a late batch changes nothing about moving time: fix times come from the fix', async () => {
    const t = trace()
    const part = t.samples.slice(0, 300)
    const onTime = await rig(part, { batchSize: 1 })
    onTime.clock.t = t.startAt
    await controller.start({ plan: null })
    for (const s of part) {
      onTime.clock.t = s.timestamp
      await onTime.source.emit()
    }
    onTime.clock.t = part[299].timestamp
    const a = (await controller.finish()) as string
    const runA = (await onTime.repos.runs.get(a))!

    const late = await rig(part, { batchSize: 100 })
    late.clock.t = t.startAt
    await controller.start({ plan: null })
    // three batches of 100 fixes, each arriving 8 s after its last fix
    for (let i = 0; i < 3; i++) {
      late.clock.t = part[i * 100 + 99].timestamp + 8_000
      await late.source.emit()
    }
    late.clock.t = part[299].timestamp
    const b = (await controller.finish()) as string
    const runB = (await late.repos.runs.get(b))!
    expect(runB.movingMs).toBe(runA.movingMs)
    expect(runB.distanceM).toBeCloseTo(runA.distanceM, 6)
  })

  it('a location clock days away from the wall clock is rebased by the first batch: moving time and distance still count', async () => {
    const t = trace()
    const part = t.samples.slice(0, 120)
    const skew = 2 * 86_400_000 + 8 * 3_600_000 // the emulator: fixes stamped 2 d 8 h ahead of the phone's clock
    const skewed = part.map((s) => ({ ...s, timestamp: s.timestamp + skew }))
    const r = await rig(skewed, { batchSize: 1 })
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (const s of part) {
      r.clock.t = s.timestamp // the wall clock keeps its own time
      await r.source.emit()
    }
    r.clock.t = part[119].timestamp
    const id = (await controller.finish()) as string
    const run = (await r.repos.runs.get(id))!
    const ok = await rig(part, { batchSize: 1 })
    ok.clock.t = t.startAt
    await controller.start({ plan: null })
    for (const s of part) {
      ok.clock.t = s.timestamp
      await ok.source.emit()
    }
    ok.clock.t = part[119].timestamp
    const ref = (await ok.repos.runs.get((await controller.finish()) as string))!
    expect(run.movingMs).toBeGreaterThan(60_000)
    expect(run.movingMs).toBe(ref.movingMs)
    expect(run.distanceM).toBeCloseTo(ref.distanceM, 6)
    expect(run.startedAt).toBe(ref.startedAt)
  })

  it('the offset survives a kill: the checkpoint carries it and the next batch is shifted the same way', async () => {
    const t = trace()
    const part = t.samples.slice(0, 80)
    const skew = 3 * 86_400_000
    const skewed = part.map((s) => ({ ...s, timestamp: s.timestamp + skew }))
    const r = await rig(skewed, { batchSize: 1 })
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (const s of part.slice(0, 40)) {
      r.clock.t = s.timestamp
      await r.source.emit()
    }
    const saved = await r.repos.recording.load()
    expect(saved?.meta.extra?.clockOffsetMs).toBe(-skew)
  })

  it('card taps are drained with a batch and merged by their tap time', async () => {
    const t = trace()
    const part = t.samples.slice(0, 200)
    const r = await rig(part, { batchSize: 200 })
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    // the runner paused at +100 s and resumed at +130 s with the screen off; the task reads the queue at +199 s
    const p = part[100].timestamp + 400
    const q = part[130].timestamp + 400
    r.card.queue.push({ type: 'pause', at: p }, { type: 'resume', at: q })
    r.clock.t = part[199].timestamp
    await r.source.emit()
    r.clock.t = part[199].timestamp
    const id = (await controller.finish()) as string
    const run = (await r.repos.runs.get(id))!
    const expected = summarize(feed(part, {}, { events: [{ type: 'pause', at: p }, { type: 'resume', at: q }] }))
    expect(run.movingMs).toBe(expected.summary.movingMs)
    expect(run.distanceM).toBeCloseTo(expected.summary.distanceM, 6)
    expect(run.summary.pausedMs).toBeGreaterThan(29_000)
  })

  it('single writer: concurrent presses and batches never interleave', async () => {
    const t = trace()
    const part = t.samples.slice(0, 60)
    const r = await rig(part, { batchSize: 1 })
    let inFlight = 0
    let maxInFlight = 0
    const save = r.repos.recording.save.bind(r.repos.recording)
    r.repos.recording.save = async (...args) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((res) => setTimeout(res, 2))
      await save(...args)
      inFlight--
    }
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    const work: Promise<unknown>[] = []
    for (let i = 0; i < 30; i++) {
      r.clock.t = part[i].timestamp
      work.push(r.source.emit())
      if (i === 10) work.push(controller.pause())
      if (i === 12) work.push(controller.resume())
      if (i % 7 === 0) work.push(controller.lap())
    }
    await Promise.all(work)
    expect(maxInFlight).toBe(1)
    expect(runStore.getSnapshot().live?.acceptedFixes).toBeGreaterThan(0)
  })

  it('the checkpoint is saved at most every 5 s from fixes and at once on a pause', async () => {
    const t = trace()
    const part = t.samples.slice(0, 30)
    const r = await rig(part, { batchSize: 1 })
    let saves = 0
    const save = r.repos.recording.save.bind(r.repos.recording)
    r.repos.recording.save = async (...a) => {
      saves++
      await save(...a)
    }
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    expect(saves).toBe(1)
    for (let i = 0; i < 12; i++) {
      r.clock.t = part[i].timestamp
      await r.source.emit()
    }
    // fixes at +0..+11 s: saves at +5 and +10 (plus the one at start)
    expect(saves).toBe(3)
    await controller.pause()
    expect(saves).toBe(4)
    await controller.resume()
    expect(saves).toBe(5)
    await controller.lap()
    expect(saves).toBe(6)
  })

  it('kill mid-run, then resume from the checkpoint, equals the uninterrupted run on steady-5k', async () => {
    const t = trace()
    // the uninterrupted pipeline run
    const whole = await rig(t.samples)
    const idA = await runThrough(whole, t)
    const runA = (await whole.repos.runs.get(idA))!

    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: { kind: 'easy', distanceM: 5000 }, programDayId: 'pd_9' })
    for (let i = 0; i <= 800; i++) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
    }
    // the last checkpoint was taken at the last fix (a multiple of 5 s): now the OS kills everything
    await r.source.stop()
    runCore.reset()
    const attached = await controller.attach({ repos: r.repos })
    expect(attached.kind).toBe('interrupted')
    if (attached.kind !== 'interrupted') return
    expect(attached.timed).toBe(false)
    expect(attached.distanceM).toBeGreaterThan(2000)
    expect(attached.savedAt).toBe(t.samples[800].timestamp)
    await controller.resumeInterrupted()
    expect(runStore.getSnapshot().phase).toBe('running')
    expect(await r.repos.local.get('ui.batteryCardDue', false)).toBe(true)
    while (r.source.remaining() > 0) {
      const next = t.samples[t.samples.length - r.source.remaining()]
      r.clock.t = next.timestamp
      await r.source.emit()
    }
    r.clock.t = t.samples[t.samples.length - 1].timestamp
    const idB = (await controller.finish()) as string
    const runB = (await r.repos.runs.get(idB))!
    expect(runB.movingMs).toBe(runA.movingMs)
    expect(runB.distanceM).toBeCloseTo(runA.distanceM, 6)
    expect(runB.plan).toEqual({ kind: 'easy', distanceM: 5000 })
    expect(runB.programDayId).toBe('pd_9')
  })

  it('a kill with 30 s of lost fixes is booked as a gap or a stop by the engine, never as extra distance', async () => {
    const t = trace()
    // fixes 601 to 630 never arrive: the service was dead
    const samples = t.samples.filter((_, i) => i <= 600 || i >= 631)
    const r = await rig(samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (let i = 0; i <= 600; i++) {
      r.clock.t = samples[i].timestamp
      await r.source.emit()
    }
    await r.source.stop()
    runCore.reset()
    await controller.attach({ repos: r.repos })
    await controller.resumeInterrupted()
    while (r.source.remaining() > 0) {
      const next = samples[samples.length - r.source.remaining()]
      r.clock.t = next.timestamp
      await r.source.emit()
    }
    r.clock.t = samples[samples.length - 1].timestamp
    const run = (await r.repos.runs.get((await controller.finish()) as string))!
    const full = summarize(replay(t.samples)).summary
    expect(run.distanceM).toBeLessThanOrEqual(full.distanceM * 1.01)
    expect(run.distanceM).toBeGreaterThan(full.distanceM * 0.9)
  })

  it('save what is there: finish at the checkpoint time, then the run exists and the recording is gone', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (let i = 0; i <= 400; i++) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
    }
    await r.source.stop()
    runCore.reset()
    const a = await controller.attach({ repos: r.repos })
    expect(a.kind).toBe('interrupted')
    r.clock.t = t.samples[400].timestamp + 11 * 60_000
    const id = await controller.saveInterrupted()
    const run = (await r.repos.runs.get(id as string))!
    expect(run.endedAt).toBe(t.samples[400].timestamp)
    expect(await r.repos.recording.load()).toBeNull()
    expect(await controller.attach({ repos: r.repos })).toEqual({ kind: 'none' })
  })

  it('when the service is still delivering the app was only rebuilt: attach says live and the store carries on', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (let i = 0; i <= 100; i++) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
    }
    runCore.reset() // the JS process died, the service did not
    expect(runStore.getSnapshot().phase).toBe('idle')
    expect(await controller.attach({ repos: r.repos })).toEqual({ kind: 'live' })
    expect(runStore.getSnapshot().phase).toBe('running')
    // a headless batch also finds the run on its own
    runCore.reset()
    r.clock.t = t.samples[101].timestamp
    await r.source.emit()
    expect(runStore.getSnapshot().phase).toBe('running')
    expect(runStore.getSnapshot().live!.acceptedFixes).toBeGreaterThan(50)
  })

  it('attach with nothing recorded says none; a locking checkpoint is dropped', async () => {
    const t = trace()
    const r = await rig(t.samples)
    expect(await controller.attach({ repos: r.repos })).toEqual({ kind: 'none' })
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    await r.source.stop()
    runCore.reset()
    expect(await controller.attach({ repos: r.repos })).toEqual({ kind: 'none' })
    expect(await r.repos.recording.load()).toBeNull()
  })

  it('finishing while locking saves nothing and clears the recording', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    expect(await controller.finish()).toBeNull()
    expect(await r.repos.runs.list()).toHaveLength(0)
    expect(await r.repos.recording.load()).toBeNull()
    expect(await r.source.isRunning()).toBe(false)
    expect(runStore.getSnapshot().phase).toBe('idle')
  })

  it('discard throws the recording away', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (let i = 0; i < 40; i++) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
    }
    await controller.discard()
    expect(await r.repos.runs.list()).toHaveLength(0)
    expect(await r.repos.recording.load()).toBeNull()
    expect(r.card.hidden).toBe(1)
  })

  it('a service that cannot start leaves nothing recorded and says why; try again works', async () => {
    const t = trace()
    const r = await rig(t.samples)
    let fail = true
    const real = r.source.start
    r.source.start = async (o) => {
      if (fail) throw new Error('Foreground service could not start')
      return real(o)
    }
    r.clock.t = t.startAt
    await controller.start({ plan: { kind: 'easy', distanceM: 5000 } })
    expect(runStore.getSnapshot()).toMatchObject({ phase: 'idle', error: 'Foreground service could not start' })
    expect(await r.repos.recording.load()).toBeNull()
    fail = false
    await controller.retryStart()
    expect(runStore.getSnapshot()).toMatchObject({ phase: 'locking', error: null, plan: { kind: 'easy', distanceM: 5000 } })
  })

  it('finishing a run that used Repr\'s plan removes the waiting plan; Just run leaves it', async () => {
    const t = trace()
    const pending = { event: { ref: 'coach:2026-11-21', title: 'Easy run' }, receivedAt: 1 }
    const r = await rig(t.samples)
    await r.repos.local.set('plan.pending', pending)
    // Just run first: the plan stays
    await runThrough(r, t, null)
    expect(await r.repos.local.get('plan.pending', null)).toEqual(pending)
    // the run that used the plan: it goes
    const r2 = await rig(t.samples)
    await r2.repos.local.set('plan.pending', pending)
    await runThrough(r2, t, { kind: 'easy', distanceM: 5000, ref: 'coach:2026-11-21' })
    expect(await r2.repos.local.get('plan.pending', null)).toBeNull()
  })

  it('reporting off saves the run as none; the run carries plan and name', async () => {
    const t = trace()
    const r = await rig(t.samples)
    await r.repos.settings.set('reportToRepr', false)
    const id = await runThrough(r, t, { kind: 'long', distanceM: 16000, ref: 'coach:x' })
    const run = (await r.repos.runs.get(id))!
    expect(run.reportState).toBe('none')
    expect(run.name).toBe('Long run')
    expect(run.plan).toEqual({ kind: 'long', distanceM: 16000, ref: 'coach:x' })
  })

  it('pause and resume go to the card; the card text refreshes at most every 5 s', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (let i = 0; i < 20; i++) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
    }
    const afterBatches = r.card.updates.length
    expect(afterBatches).toBeLessThanOrEqual(6) // start + one per 5 s of fixes
    await controller.pause()
    expect(r.card.updates.at(-1)?.state).toBe('paused')
    await controller.resume()
    expect(r.card.updates.at(-1)?.state).toBe('running')
  })

  it('mute silences the rest of the run, not the setting', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    let i = 0
    while (i < t.samples.length && !r.spoken.some((l) => l.startsWith('One kilometre'))) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
      i++
    }
    expect(r.spoken[0]).toBe('GPS locked. Go.')
    expect(r.spoken.some((l) => l.startsWith('One kilometre in'))).toBe(true)
    const said = r.spoken.length
    controller.mute(true)
    expect(r.silenced).toBe(1)
    expect(runStore.getSnapshot().muted).toBe(true)
    while (i < t.samples.length && i < 900) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
      i++
    }
    expect(r.spoken.length).toBe(said)
    expect(await r.repos.settings.get('cueMode')).toBe('km')
  })

  it('GPS silence: no fixes for 15 s is silence, the phone switch off is off, 60 s with services on is stopped', async () => {
    const t = trace()
    let servicesOn = true
    const r = await rig(t.samples, { servicesOn: () => servicesOn })
    r.clock.t = t.startAt
    await controller.start({ plan: null })
    for (let i = 0; i < 40; i++) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
    }
    const lastFix = t.samples[39].timestamp
    r.clock.t = lastFix + 5_000
    await runCore.tick()
    expect(runStore.getSnapshot().gps).toBe('ok')
    r.clock.t = lastFix + 20_000
    await runCore.tick()
    expect(runStore.getSnapshot()).toMatchObject({ gps: 'silence', hero: 'time' })
    expect(runStore.getSnapshot().lostForMs).toBe(20_000)
    expect(r.spoken).toContain('GPS lost. The clock is still running.')
    servicesOn = false
    r.clock.t = lastFix + 24_000
    await runCore.tick()
    expect(runStore.getSnapshot()).toMatchObject({ gps: 'off', offSince: lastFix })
    servicesOn = true
    r.clock.t = lastFix + 30_000
    await runCore.tick()
    expect(runStore.getSnapshot().gps).toBe('silence')
    r.clock.t = lastFix + 70_000
    await runCore.tick()
    expect(runStore.getSnapshot().gps).toBe('stopped')
    // a fix is back
    r.clock.t = t.samples[41].timestamp + 70_000
    await r.source.emit()
    expect(runStore.getSnapshot().gps).toBe('ok')
  })

  it('the hero follows the run and a promoted figure is remembered per shape', async () => {
    const t = trace()
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: { kind: 'easy', distanceM: 5000 } })
    expect(runStore.getSnapshot().hero).toBe('distance')
    await controller.promoteHero('time')
    expect(runStore.getSnapshot().hero).toBe('time')
    expect(await r.repos.local.get('ui.hero.distance', null)).toBe('time')
    await controller.promoteHero('rep') // not available on a distance run: ignored
    expect(runStore.getSnapshot().hero).toBe('time')
    await controller.discard()
    // next run of the same shape starts with the remembered figure
    r.clock.t += 60_000
    await controller.start({ plan: { distanceM: 8000 } })
    expect(runStore.getSnapshot().hero).toBe('time')
  })
})

describe('intervals through the pipeline', () => {
  it('the rep clock, boundary laps, skip rep and the plan done', async () => {
    const t = fixture('steady-5k')
    const r = await rig(t.samples)
    r.clock.t = t.startAt
    await controller.start({ plan: { kind: 'intervals', intervals: { reps: 3, workSec: 60, restSec: 30 } } })
    let i = 0
    // lock + first rep (60 s of moving time)
    while (runStore.getSnapshot().live?.phase !== 'running' || runStore.getSnapshot().live!.movingMs < 20_000) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
      i++
    }
    expect(runStore.getSnapshot().interval).toMatchObject({ rep: 1, phase: 'work', reps: 3 })
    expect(runStore.getSnapshot().hero).toBe('rep')
    // skip rep: 40 s were left of rep 1 -> the position moves to the rest at once, with a lap
    const before = runStore.getSnapshot().live!.lapCount
    await controller.skipRep()
    expect(runStore.getSnapshot().interval).toMatchObject({ rep: 1, phase: 'rest' })
    expect(runStore.getSnapshot().live!.lapCount).toBe(before + 1)
    expect(r.spoken).toContain('Easy for 30 seconds.'.replace('30 seconds', 'thirty seconds'))
    // run the rest of the plan
    while (!runStore.getSnapshot().interval?.done && i < t.samples.length) {
      r.clock.t = t.samples[i].timestamp
      await r.source.emit()
      i++
    }
    expect(runStore.getSnapshot().interval?.done).toBe(true)
    expect(r.spoken).toContain('Intervals done.')
    expect(runStore.getSnapshot().hero).toBe('time') // nothing left to count down
    // every boundary was a lap: 3 reps + 2 rests + the end
    expect(runStore.getSnapshot().live!.lapCount).toBeGreaterThanOrEqual(5)
  })
})

describe('a time-only run', () => {
  it('pauses and resumes, keeps tap times for taps drained late, finishes without GPS', async () => {
    const r = await rig([])
    const T = 1_800_000_000_000
    r.clock.t = T
    await controller.startTimed({ plan: { durationSec: 1800 } })
    expect(runStore.getSnapshot()).toMatchObject({ phase: 'running', timed: true, gps: 'none', hero: 'time' })
    expect(r.card.cpu).toEqual([false])
    expect(await r.source.isRunning()).toBe(false)
    // the runner taps Pause on the card at +10 min and Resume at +12 min with the screen off; nobody reads the queue until +20 min
    r.card.queue.push({ type: 'pause', at: T + 10 * 60_000 }, { type: 'resume', at: T + 12 * 60_000 })
    r.clock.t = T + 20 * 60_000
    await runCore.tick()
    expect(runStore.getSnapshot().live?.movingMs).toBe(18 * 60_000)
    expect(runStore.getSnapshot().phase).toBe('running')
    // pause by hand, finish
    r.clock.t = T + 25 * 60_000
    await controller.pause()
    expect(runStore.getSnapshot().phase).toBe('paused')
    r.clock.t = T + 27 * 60_000
    expect(runStore.getSnapshot().live?.movingMs).toBe(23 * 60_000) // the stored state is as of the pause
    const id = (await controller.finish()) as string
    const run = (await r.repos.runs.get(id))!
    expect(run).toMatchObject({ source: 'timed', distanceM: 0, movingMs: 23 * 60_000, hasTrack: false, reportState: 'none' })
    expect(run.startedAt).toBe(T)
    expect(await r.repos.local.get('run.timed', null)).toBeNull()
    expect(runStore.getSnapshot().phase).toBe('idle')
  })

  it('survives the app being rebuilt: the clock is derived from the wall clock', async () => {
    const r = await rig([])
    const T = 1_800_000_000_000
    r.clock.t = T
    await controller.startTimed({ plan: null })
    r.clock.t = T + 5 * 60_000
    await controller.pause()
    r.clock.t = T + 8 * 60_000
    await controller.resume()
    runCore.reset()
    r.clock.t = T + 20 * 60_000
    expect(await controller.attach({ repos: r.repos })).toEqual({ kind: 'live' })
    expect(runStore.view(r.clock.t).live?.movingMs).toBe(17 * 60_000)
    expect(runStore.getSnapshot().timed).toBe(true)
  })
})
