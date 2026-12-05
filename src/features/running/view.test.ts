// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { LiveStats } from '../../engine/recorder'
import { emptyRejectCounts } from '../../engine/types'
import { IDLE_SNAPSHOT, type RunSnapshot } from '../../run/store'
import { intervalPosition } from '../../run/intervals'
import { BACK_HINT, HOLD_MS, SlabTouchGuard, intervalBody, runningView, shortTime } from './view'

function live(o: Partial<LiveStats> = {}): LiveStats {
  return {
    phase: 'running',
    paused: null,
    distanceM: 4380,
    movingMs: (29 * 60 + 21) * 1000,
    elapsedMs: 0,
    currentPaceSecPerKm: 402,
    averagePaceSecPerKm: 402,
    lastFix: null,
    acceptedFixes: 100,
    rejectedFixes: 0,
    rejectionCounts: emptyRejectCounts(),
    completedSplits: 4,
    lapCount: 0,
    elevationGainM: 0,
    elevationLossM: 0,
    ...o,
  }
}

const snap = (o: Partial<RunSnapshot> = {}): RunSnapshot => ({
  ...IDLE_SNAPSHOT,
  phase: 'running',
  live: live(),
  plan: { kind: 'easy', distanceM: 5000 },
  gps: 'ok',
  gpsAccuracyM: 6,
  hero: 'distance',
  startedAt: 1,
  ...o,
})

const view = (s: RunSnapshot, o: { cueMode?: 'km' | 'time5' | 'alerts' | 'off'; units?: 'km' | 'mi'; backHint?: boolean } = {}) =>
  runningView({ snap: s, units: o.units ?? 'km', cueMode: o.cueMode ?? 'km', tzOffsetMin: 0, backHint: o.backHint })

const T0 = Date.UTC(2026, 10, 21, 8, 49)

describe('Running: no pace yet', () => {
  it('says Getting pace instead of an empty dash while running with GPS', () => {
    const v = view(snap({ live: live({ currentPaceSecPerKm: null }) }))
    expect(v.small.find((f) => f.label === 'PACE')?.hint).toBe('Getting pace')
  })
  it('a pace, a pause or a time-only run has no such line', () => {
    expect(view(snap()).small.find((f) => f.label === 'PACE')?.hint).toBeUndefined()
    expect(view(snap({ phase: 'paused', live: live({ currentPaceSecPerKm: null }) })).small.find((f) => f.label === 'PACE')?.hint).toBeUndefined()
  })
})

describe('Running: easy 5 km', () => {
  const v = view(snap())
  it('the status row: plan in Air with a live dot, GPS good', () => {
    expect(v.status).toEqual({ dot: 'live', label: 'EASY · 5 KM', tone: 'accent' })
    expect(v.gpsText).toBe('GPS GOOD')
  })
  it('distance is the hero, with the progress to go', () => {
    expect(v).toMatchObject({ heroKind: 'distance', heroLabel: 'DISTANCE', heroValue: '4.38', heroUnit: 'KM', heroTone: 'ink' })
    expect(v.progress).toMatchObject({ right: '0.62 KM TO GO', left: '0', tone: 'accent' })
    expect(v.progress!.fraction).toBeCloseTo(0.876, 3)
  })
  it('time and pace are the two small figures; time is promotable', () => {
    expect(v.small).toEqual([
      { label: 'TIME', value: '29:21', tone: 'ink', promote: 'time' },
      { label: 'PACE', value: '6:42', unit: '/KM', tone: 'ink', promote: null },
    ])
  })
  it('the first minute says the voice is on, then the line goes', () => {
    expect(view(snap({ live: live({ movingMs: 20_000 }) })).body).toBe('Voice is on. Screen off is fine, Runr keeps recording.')
    expect(view(snap({ live: live({ movingMs: 20_000 }) }), { cueMode: 'off' }).body).toBe('Voice is off. Screen off is fine, Runr keeps recording.')
    expect(view(snap({ live: live({ movingMs: 20_000 }), muted: true })).body).toBe('Voice is off. Screen off is fine, Runr keeps recording.')
    expect(v.body).toBeNull()
  })
  it('pills: Lap and Mute voice; the slab is a 600 ms hold to pause', () => {
    expect(v.pills).toEqual(['lap', 'mute'])
    expect(v.slab).toEqual({ label: 'HOLD TO STOP THE CLOCK', figure: 'Pause', action: 'pause', holdMs: HOLD_MS })
    expect(HOLD_MS).toBe(600)
  })
  it('muted shows Voice on; Speak off has no mute pill', () => {
    expect(view(snap({ muted: true })).pills).toEqual(['lap', 'unmute'])
    expect(view(snap(), { cueMode: 'off' }).pills).toEqual(['lap'])
  })
  it('miles', () => {
    const m = view(snap({ live: live({ distanceM: 4828.032 }), plan: { kind: 'easy', distanceM: 8046.72 } }), { units: 'mi' })
    expect(m).toMatchObject({ heroValue: '3.00', heroUnit: 'MI' })
    expect(m.progress?.right).toBe('2.00 MI TO GO')
    expect(m.small[1]).toMatchObject({ unit: '/MI' })
  })
  it('accuracy over 10 m reads GPS ±N M', () => {
    expect(view(snap({ gpsAccuracyM: 18.4 })).gpsText).toBe('GPS ±18 M')
    expect(view(snap({ gpsAccuracyM: null })).gpsText).toBeNull()
  })
})

describe('Running: just run, time target', () => {
  it('Just run: JUST RUN, distance hero, no progress bar', () => {
    const v = view(snap({ plan: null }))
    expect(v.status.label).toBe('JUST RUN')
    expect(v.heroKind).toBe('distance')
    expect(v.progress).toBeNull()
  })
  it('a time target: time hero and minutes to go', () => {
    const v = view(snap({ plan: { durationSec: 1800 }, hero: 'time' }))
    expect(v).toMatchObject({ heroKind: 'time', heroLabel: 'TIME', heroValue: '29:21' })
    expect(v.progress?.right).toBe('39 S TO GO')
    expect(v.small.map((f) => f.label)).toEqual(['DISTANCE', 'PACE'])
    expect(view(snap({ plan: { durationSec: 1800 }, hero: 'time', live: live({ movingMs: 18 * 60_000 }) })).progress?.right).toBe('12 MIN TO GO')
    expect(view(snap({ plan: { durationSec: 1800 }, hero: 'time', live: live({ movingMs: 1_790_000 }) })).progress?.right).toBe('10 S TO GO')
  })
})

describe('Running: intervals', () => {
  const plan = { kind: 'intervals' as const, intervals: { reps: 5, workSec: 240, restSec: 120 } }
  const at = (movingMs: number) => snap({ plan, hero: 'rep', live: live({ movingMs }), interval: intervalPosition(movingMs, plan.intervals, 0) })
  it('rep 3 of 5, hard: the countdown is the hero in Air, five eggs, pace and total', () => {
    // rep 3 starts at 720 s; 79 s in
    const v = view(at(720_000 + 79_000))
    expect(v.status).toEqual({ dot: 'live', label: 'REP 3 OF 5 · HARD', tone: 'accent' })
    expect(v).toMatchObject({ heroKind: 'rep', heroLabel: 'REP ENDS IN', heroValue: '2:41', heroTone: 'accent' })
    expect(v.eggs).toEqual(['done', 'done', 'now', 'planned', 'planned'])
    expect(v.progress?.fraction).toBeCloseTo(79 / 240, 3)
    expect(v.small.map((f) => f.label)).toEqual(['PACE', 'TOTAL'])
    expect(v.pills).toEqual(['skip', 'mute'])
    expect(v.body).toBe('5 × 4:00 hard, 2:00 easy. Next: 2:00 easy jog, then rep 4.')
  })
  it('the countdown rounds up, so it never shows 0:00 early', () => {
    expect(view(at(239_100)).heroValue).toBe('0:01')
  })
  it('in a rest the next rep is the ringed egg and the label says rest', () => {
    const v = view(at(240_000 + 30_000))
    expect(v.heroLabel).toBe('REST ENDS IN')
    expect(v.status.label).toBe('REP 1 OF 5 · EASY')
    expect(v.eggs).toEqual(['done', 'now', 'planned', 'planned', 'planned'])
    expect(v.body).toBe('5 × 4:00 hard, 2:00 easy. Next: rep 2, 4:00 hard.')
  })
  it('the last rep says the end is next; when done, time takes over and Lap is back', () => {
    expect(intervalBody(at(1_440_000 + 10_000))).toBe('5 × 4:00 hard, 2:00 easy. Next: the end.')
    const done = view(snap({ plan, hero: 'time', live: live({ movingMs: 1_700_000 }), interval: intervalPosition(1_700_000, plan.intervals, 0) }))
    expect(done.pills).toEqual(['lap', 'mute'])
    expect(done.status.label).toBe('5 × 4 MIN')
    expect(done.eggs).toBeNull()
  })
  it('run/walk uses run and walk words', () => {
    const rw = { kind: 'run_walk' as const, intervals: { reps: 10, workSec: 60, restSec: 60 } }
    const v = view(snap({ plan: rw, hero: 'rep', live: live({ movingMs: 3 * 120_000 + 70_000 }), interval: intervalPosition(3 * 120_000 + 70_000, rw.intervals, 0) }))
    expect(v.status.label).toBe('RUN 4 OF 10 · WALK')
    expect(v.heroLabel).toBe('WALK ENDS IN')
    expect(v.pills[0]).toBe('skip')
  })
})

describe('Running: the state table', () => {
  it('locking: LOCKING GPS, 0:00, no slab, Finish run', () => {
    const v = view(snap({ phase: 'locking', live: live({ phase: 'locking', movingMs: 0, distanceM: 0 }), gps: 'locking', gpsAccuracyM: 22 }))
    expect(v.status).toEqual({ dot: 'ring', label: 'LOCKING GPS', tone: 'ink' })
    expect(v.heroValue).toBe('0:00')
    expect(v.slab).toBeNull()
    expect(v.pills).toEqual(['finish'])
    expect(v.gpsText).toBe('GPS ±22 M')
  })

  it('auto-paused: all grey, no slab, the sentence, Finish run', () => {
    const v = view(snap({ phase: 'auto_paused', live: live({ paused: 'auto', distanceM: 2510, movingMs: (16 * 60 + 49) * 1000, currentPaceSecPerKm: null }) }))
    expect(v.status).toEqual({ dot: 'hollow', label: 'AUTO-PAUSED', tone: 'ink2' })
    expect(v).toMatchObject({ heroLabel: 'DISTANCE · STOPPED', heroValue: '2.51', heroTone: 'ink3' })
    expect(v.small.map((f) => f.tone)).toEqual(['ink3', 'ink3'])
    expect(v.small[1].value).toBe('–:––')
    expect(v.slab).toBeNull()
    expect(v.pills).toEqual(['finish'])
    expect(v.body).toBe('You stopped. Runr starts the clock again when you move.')
    expect(v.bodyTone).toBe('ink')
    expect(v.progress?.right).toBe('2.49 KM TO GO')
    expect(v.progress?.tone).toBe('ink2')
  })

  it('paused by hand: ink 2 figures, Finish run, slab Resume', () => {
    const v = view(snap({ phase: 'paused', live: live({ paused: 'manual' }) }))
    expect(v.status).toMatchObject({ label: 'PAUSED', dot: 'hollow' })
    expect(v.heroTone).toBe('ink2')
    expect(v.body).toBe('The clock is stopped.')
    expect(v.pills).toEqual(['finish'])
    expect(v.slab).toEqual({ label: 'STARTS THE CLOCK AGAIN', figure: 'Resume', action: 'resume' })
  })

  it('GPS silence: time is the hero, distance marked paused, the gap sentence, no Lap', () => {
    const v = view(snap({ gps: 'silence', hero: 'time', lostForMs: 42_000, live: live({ distanceM: 3610, movingMs: (24 * 60 + 3) * 1000 }) }))
    expect(v.status).toEqual({ dot: 'hollow', label: 'NO GPS', tone: 'ink' })
    expect(v.gpsText).toBe('LOST 0:42 AGO')
    expect(v).toMatchObject({ heroKind: 'time', heroLabel: 'TIME', heroValue: '24:03' })
    expect(v.progress).toMatchObject({ right: '5 KM', rightTone: 'ink3' })
    expect(v.small[0]).toMatchObject({ label: 'DISTANCE · PAUSED', value: '3.61', tone: 'ink3' })
    expect(v.body).toContain('Distance waits for GPS. The clock keeps running.')
    expect(v.pills).toEqual(['mute'])
    expect(v.slab?.action).toBe('pause')
  })

  it('location switched off mid-run: red, since 8:49, the headline, Hold to pause, Turn on location', () => {
    const v = view(snap({ gps: 'off', hero: 'time', offSince: T0, live: live({ distanceM: 3610, movingMs: (24 * 60 + 3) * 1000 }) }))
    expect(v.status).toEqual({ dot: 'red', label: 'LOCATION IS OFF', tone: 'warn' })
    expect(v.gpsText).toBe('SINCE 8:49')
    expect(v.heroTone).toBe('ink') // white: red is only the state
    expect(v.headline).toBe('Distance has stopped.')
    expect(v.progress).toBeNull()
    expect(v.body).toBe('The clock keeps going. Turn location back on to carry on.')
    expect(v.small.map((f) => f.tone)).toEqual(['ink3', 'ink3'])
    expect(v.pills).toEqual(['hold_pause'])
    expect(v.slab).toEqual({ label: 'OPENS LOCATION SETTINGS', figure: 'Turn on location', action: 'location_settings' })
  })

  it('location stopped: red, the sentence, Restart location', () => {
    const v = view(snap({ gps: 'stopped', hero: 'time' }))
    expect(v.status).toEqual({ dot: 'red', label: 'LOCATION STOPPED', tone: 'warn' })
    expect(v.body).toBe('Location stopped delivering.')
    expect(v.slab).toMatchObject({ figure: 'Restart location', action: 'restart_location' })
  })

  it('the service could not start: a red line with the reason, Try again, nothing recorded', () => {
    const v = view({ ...IDLE_SNAPSHOT, error: 'Foreground service could not start' })
    expect(v.status).toMatchObject({ dot: 'red', tone: 'warn' })
    expect(v.body).toBe('Foreground service could not start')
    expect(v.bodyTone).toBe('warn')
    expect(v.slab).toMatchObject({ figure: 'Try again', action: 'retry' })
    expect(v.pills).toEqual([])
  })

  it('a time-only run: time hero, DISTANCE · NOT MEASURED, no GPS line, no Lap or Mute', () => {
    const v = view(snap({ timed: true, gps: 'none', hero: 'time', plan: null, live: live({ distanceM: 0, movingMs: 600_000 }) }))
    expect(v.status).toEqual({ dot: 'hollow', label: 'TIME ONLY', tone: 'ink' })
    expect(v.gpsText).toBeNull()
    expect(v.heroKind).toBe('time')
    expect(v.small).toEqual([{ label: 'DISTANCE · NOT MEASURED', value: '–', tone: 'ink3', promote: null }])
    expect(v.pills).toEqual([])
    expect(v.slab?.action).toBe('pause')
  })

  it('a vehicle prompt swaps the body and offers the plain Pause pill', () => {
    const v = view(snap({ vehiclePrompt: true }))
    expect(v.body).toBe('Moving like a vehicle.')
    expect(v.pills).toEqual(['pause'])
  })

  it('Android back shows the one line and nothing else changes', () => {
    const v = view(snap(), { backHint: true })
    expect(v.body).toBe(BACK_HINT)
    expect(v.slab?.action).toBe('pause')
  })
})

describe('shortTime', () => {
  it('drops AM and PM', () => {
    expect(shortTime(T0, 0)).toBe('8:49')
    expect(shortTime(Date.UTC(2026, 10, 21, 20, 5), 0)).toBe('8:05')
  })
})

describe('Running: a hold that fired leaves the run paused', () => {
  it('the slab is a hold for Pause and a one-tap for Resume, so the release of the hold lands on the new slab', () => {
    const running = runningView({ snap: { ...IDLE_SNAPSHOT, phase: 'running' } as RunSnapshot, units: 'km', cueMode: 'km', tzOffsetMin: 0, backHint: false })
    const paused = runningView({ snap: { ...IDLE_SNAPSHOT, phase: 'paused' } as RunSnapshot, units: 'km', cueMode: 'km', tzOffsetMin: 0, backHint: false })
    expect(running.slab).toMatchObject({ action: 'pause', holdMs: HOLD_MS })
    expect(paused.slab).toMatchObject({ action: 'resume' })
    expect(paused.slab?.holdMs).toBeUndefined()
  })

  it('drops the release of a touch that was down when the slab changed, however long the hold lasts, and nothing else', () => {
    const g = new SlabTouchGuard()
    // the hold: finger down, Pause fires at 600 ms, the slab becomes Resume, the finger stays down (even 6 s), then lifts
    g.touchStart()
    g.slabChanged()
    expect(g.allowPress()).toBe(false)
    g.touchEnded()
    // a fresh tap on Resume works
    g.touchStart()
    expect(g.allowPress()).toBe(true)
    g.touchEnded()
    expect(g.allowPress()).toBe(true)
    // a change with no finger down (the card paused the run, a screen reader clicks) blocks nothing
    g.slabChanged()
    expect(g.allowPress()).toBe(true)
  })

  it('when the release of the hold never reaches the guard (the old slab was unmounted), the next single tap on Resume still presses', () => {
    const g = new SlabTouchGuard()
    g.touchStart()
    g.slabChanged() // Pause fired under the finger; no touchEnded ever comes
    expect(g.allowPress()).toBe(false)
    g.touchStart() // the runner taps Resume once
    expect(g.allowPress()).toBe(true)
  })
})
