// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { RunPlan } from '@goose/flock-events'
import type { LiveStats } from '../engine/recorder'
import { emptyRejectCounts } from '../engine/types'
import { cues, INITIAL_CUE_STATE, lapLine, voiceScript, type CueMode, type CueState } from './cues'

const T0 = 1_800_000_000_000

function live(o: Partial<LiveStats> = {}): LiveStats {
  return {
    phase: 'running',
    paused: null,
    distanceM: 0,
    movingMs: 0,
    elapsedMs: 0,
    currentPaceSecPerKm: null,
    averagePaceSecPerKm: null,
    lastFix: { timestamp: T0, lat: 0, lon: 0, accuracy: 5, altitude: null, speed: 3 },
    acceptedFixes: 1,
    rejectedFixes: 0,
    rejectionCounts: emptyRejectCounts(),
    completedSplits: 0,
    lapCount: 0,
    elevationGainM: 0,
    elevationLossM: 0,
    ...o,
  }
}

/** Drive cues over a series of read-outs; returns every spoken line in order. */
function drive(plan: RunPlan | null, mode: CueMode, frames: Partial<LiveStats>[], opts: { units?: 'km' | 'mi'; skipMs?: number; paceAlerts?: boolean } = {}): string[] {
  let state: CueState = INITIAL_CUE_STATE
  let prev: LiveStats | null = null
  const said: string[] = []
  let t = T0
  for (const f of frames) {
    t += 1000
    const next = live({ lastFix: { timestamp: t, lat: 0, lon: 0, accuracy: 5, altitude: null, speed: 3 }, ...f })
    const r = cues(prev, next, plan, mode, state, { units: opts.units ?? 'km', now: t, skipMs: opts.skipMs, paceAlerts: opts.paceAlerts })
    state = r.state
    said.push(...r.cues.map((c) => c.text))
    prev = next
  }
  return said
}

const easy5: RunPlan = { kind: 'easy', distanceM: 5000 }
const frame = (km: number, sec: number, splits = Math.floor(km)): Partial<LiveStats> => ({
  distanceM: km * 1000,
  movingMs: sec * 1000,
  completedSplits: splits,
  averagePaceSecPerKm: sec / km,
  currentPaceSecPerKm: sec / km,
})

describe('start line, by kind', () => {
  const start = (plan: RunPlan | null) => drive(plan, 'km', [{ phase: 'locking', distanceM: 0 }, frame(0.01, 3, 0)])[0]
  it('the spoken lines', () => {
    expect(start({ kind: 'easy', distanceM: 5000 })).toBe("Easy five kilometres. Settle in. If you can't talk, slow down.")
    expect(start({ kind: 'long', distanceM: 16000 })).toBe('Long run, sixteen kilometres. Start slower than you think.')
    expect(start({ kind: 'tempo', durationSec: 1500 })).toBe('Tempo, twenty-five minutes. Comfortably hard: a few words at a time.')
    expect(start({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } })).toBe('Five times four minutes hard, two minutes easy. Rep one: go.')
    expect(start({ kind: 'run_walk', intervals: { reps: 10, workSec: 60, restSec: 60 } })).toBe('Run one minute, walk one minute, ten times. Run: go.')
    expect(start({ kind: 'recovery', durationSec: 1200 })).toBe('Recovery run. Keep it very easy.')
    expect(start({ distanceM: 8000 })).toBe('Eight kilometres. Go.')
    expect(start({ durationSec: 1800 })).toBe('Thirty minutes. Go.')
    expect(start(null)).toBe('GPS locked. Go.')
  })
  it('is said once, after the lock, never while locking', () => {
    const said = drive(null, 'km', [{ phase: 'locking' }, { phase: 'locking' }, frame(0.01, 3, 0), frame(0.02, 4, 0)])
    expect(said).toEqual(['GPS locked. Go.'])
  })
})

describe('cue modes', () => {
  const run = [frame(0.01, 3, 0), frame(1.0, 412, 1), frame(2.0, 818, 2), frame(2.5, 1020, 2), frame(4.0, 1628, 4), frame(5.0, 2030, 5)]
  it('km: every split, halfway, one to go, plan done', () => {
    expect(drive(easy5, 'km', run)).toEqual([
      "Easy five kilometres. Settle in. If you can't talk, slow down.",
      'One kilometre in six fifty-two. Pace six fifty-two.',
      'Two kilometres in thirteen thirty-eight. Pace six forty-nine.',
      'Halfway. Hold this pace.',
      'Four kilometres in twenty-seven oh eight. Pace six forty-seven. One to go.',
      'Five kilometres in thirty-three fifty. Pace six forty-six. Easy run done. Walk it out.',
    ])
  })
  it('alerts: no split lines, but the start, halfway, one to go and done', () => {
    expect(drive(easy5, 'alerts', run)).toEqual([
      "Easy five kilometres. Settle in. If you can't talk, slow down.",
      'Halfway. Hold this pace.',
      'One to go.',
      'Five kilometres in thirty-three fifty. Pace six forty-six. Easy run done. Walk it out.',
    ])
  })
  it('off: nothing at all', () => {
    expect(drive(easy5, 'off', run)).toEqual([])
  })
  it('time5: a line every five minutes of moving time, no split lines', () => {
    const said = drive(null, 'time5', [frame(0.01, 3, 0), frame(0.78, 300, 0), frame(1.6, 600, 1)])
    expect(said).toEqual(['GPS locked. Go.', 'Five minutes. Point seven eight kilometres. Pace six twenty-five.', 'Ten minutes. One point six kilometres. Pace six fifteen.'])
  })
  it('state advances in a quiet mode, so nothing fires late', () => {
    let state = INITIAL_CUE_STATE
    const next = live({ ...frame(2.0, 818, 2) })
    state = cues(null, next, null, 'off', state, { units: 'km', now: T0 }).state
    expect(state.announcedSplits).toBe(2)
    expect(state.started).toBe(true)
  })
  it('a jump over two splits says only the latest', () => {
    const said = drive(null, 'km', [frame(0.01, 3, 0), frame(2.0, 818, 2)])
    expect(said).toEqual(['GPS locked. Go.', 'Two kilometres in thirteen thirty-eight. Pace six forty-nine.'])
  })
  it('miles: the unit and the pace follow the runner', () => {
    const said = drive(null, 'km', [frame(0.01, 3, 0), { distanceM: 1609.344, movingMs: 660_000, completedSplits: 1, averagePaceSecPerKm: 410 }], { units: 'mi' })
    expect(said[1]).toBe('One mile in eleven minutes. Pace eleven.')
  })
})

describe('halfway and one to go', () => {
  it('a time target: halfway at half the time, then the plan done', () => {
    const plan: RunPlan = { durationSec: 1800 }
    const said = drive(plan, 'km', [frame(0.01, 3, 0), { movingMs: 900_000, distanceM: 2400 }, { movingMs: 1_800_000, distanceM: 4800, completedSplits: 4 }])
    expect(said).toContain('Halfway. Hold this pace.')
    expect(said[said.length - 1]).toBe("Thirty minutes. That's the plan done.")
  })
  it('one to go needs a target of at least 3 km', () => {
    const short: RunPlan = { distanceM: 2000 }
    const said = drive(short, 'alerts', [frame(0.01, 3, 0), frame(1.0, 400, 1), frame(2.0, 800, 2)])
    expect(said).not.toContain('One to go.')
    const three: RunPlan = { distanceM: 3000 }
    expect(drive(three, 'alerts', [frame(0.01, 3, 0), frame(2.0, 800, 2), frame(3.0, 1200, 3)])).toContain('One to go.')
  })
  it('an own target with no kind is the target, not the plan', () => {
    const said = drive({ distanceM: 3000 }, 'km', [frame(0.01, 3, 0), frame(3.0, 1200, 3)])
    expect(said[said.length - 1]).toBe("Three kilometres in twenty minutes. Pace six forty. That's the target done. Walk it out.")
  })
  it('no halfway or one to go on Just run', () => {
    const said = drive(null, 'km', [frame(0.01, 3, 0), frame(5.0, 2000, 5)])
    expect(said.some((l) => l.includes('Halfway') || l.includes('One to go'))).toBe(false)
  })
})

describe('pause, resume and GPS', () => {
  it('auto-pause and resume', () => {
    const said = drive(null, 'km', [frame(0.01, 3, 0), { paused: 'auto', phase: 'paused' }, { paused: null, phase: 'running' }])
    expect(said).toEqual(['GPS locked. Go.', 'Paused.', 'Going again.'])
  })
  it('GPS lost after 15 s without a fix, back when a fix returns', () => {
    let state = INITIAL_CUE_STATE
    const fix = T0
    const a = live({ lastFix: { timestamp: fix, lat: 0, lon: 0, accuracy: 5, altitude: null, speed: 3 } })
    let r = cues(null, a, null, 'km', state, { units: 'km', now: fix + 1000 })
    state = r.state
    r = cues(a, a, null, 'km', state, { units: 'km', now: fix + 14_000 })
    expect(r.cues).toEqual([])
    state = r.state
    r = cues(a, a, null, 'km', state, { units: 'km', now: fix + 16_000 })
    expect(r.cues.map((c) => c.text)).toEqual(['GPS lost. The clock is still running.'])
    state = r.state
    r = cues(a, a, null, 'km', state, { units: 'km', now: fix + 30_000 })
    expect(r.cues).toEqual([]) // said once
    state = r.state
    const b = live({ lastFix: { timestamp: fix + 31_000, lat: 0, lon: 0, accuracy: 5, altitude: null, speed: 3 } })
    r = cues(a, b, null, 'km', state, { units: 'km', now: fix + 31_500 })
    expect(r.cues.map((c) => c.text)).toEqual(['GPS back.'])
  })
  it('a paused run is never "GPS lost"', () => {
    const a = live({ phase: 'paused', paused: 'manual', lastFix: { timestamp: T0, lat: 0, lon: 0, accuracy: 5, altitude: null, speed: 0 } })
    const r = cues(a, a, null, 'km', { ...INITIAL_CUE_STATE, started: true }, { units: 'km', now: T0 + 60_000 })
    expect(r.cues).toEqual([])
  })
})

describe('pace alert', () => {
  const plan: RunPlan = { kind: 'easy', distanceM: 10_000, paceRangeSecPerKm: [390, 420] } // 6:30 to 7:00, middle 6:45 = 405
  const fast = (n: number): Partial<LiveStats> => ({ currentPaceSecPerKm: 340, distanceM: 100 * n, movingMs: n * 1000, averagePaceSecPerKm: 340 })
  it('speaks only after the deviation is sustained for 15 s, with the range', () => {
    const frames: Partial<LiveStats>[] = [frame(0.01, 3, 0)]
    for (let i = 1; i <= 20; i++) frames.push(fast(i))
    const said = drive(plan, 'km', frames)
    const alerts = said.filter((l) => l.startsWith('A bit'))
    expect(alerts).toEqual(['A bit fast. Aim for six thirty to seven.'])
    // not before 15 s: the first alert comes after frame 16 at the earliest
    const early = drive(plan, 'km', [frame(0.01, 3, 0), ...Array.from({ length: 10 }, (_, i) => fast(i + 1))])
    expect(early.some((l) => l.startsWith('A bit'))).toBe(false)
  })
  it('at most once every 60 s', () => {
    const frames: Partial<LiveStats>[] = [frame(0.01, 3, 0)]
    // fast 20 s, in range for 1 s, fast again 20 s: a second sustained deviation 22 s after the first
    for (let i = 1; i <= 20; i++) frames.push(fast(i))
    frames.push({ currentPaceSecPerKm: 405, distanceM: 2100, movingMs: 21_000 })
    for (let i = 22; i <= 45; i++) frames.push(fast(i))
    expect(drive(plan, 'km', frames).filter((l) => l.startsWith('A bit'))).toHaveLength(1)
  })
  it('slow says slow; the setting turns it off', () => {
    const slow = (n: number): Partial<LiveStats> => ({ currentPaceSecPerKm: 480, distanceM: 100 * n, movingMs: n * 1000 })
    const frames = [frame(0.01, 3, 0), ...Array.from({ length: 20 }, (_, i) => slow(i + 1))]
    expect(drive(plan, 'km', frames).some((l) => l === 'A bit slow. Aim for six thirty to seven.')).toBe(true)
    expect(drive(plan, 'km', frames, { paceAlerts: false }).some((l) => l.startsWith('A bit'))).toBe(false)
  })
})

describe('intervals and run/walk', () => {
  const plan: RunPlan = { kind: 'intervals', intervals: { reps: 3, workSec: 240, restSec: 120 } }
  const at = (sec: number): Partial<LiveStats> => ({ movingMs: sec * 1000, distanceM: sec * 3, completedSplits: Math.floor((sec * 3) / 1000) })
  it('says each boundary once', () => {
    const said = drive(plan, 'km', [frame(0.01, 3, 0), at(100), at(240), at(300), at(360), at(600), at(720), at(960), at(1100)])
    expect(said).toEqual([
      'Three times four minutes hard, two minutes easy. Rep one: go.',
      'Easy for two minutes.',
      'Rep two of three. Hard for four minutes.',
      'Easy for two minutes.',
      'Last one. Hard for four minutes.',
      'Intervals done.',
    ])
  })
  it('splits are not read on an interval plan', () => {
    const said = drive(plan, 'km', [frame(0.01, 3, 0), { movingMs: 100_000, distanceM: 1100, completedSplits: 1 }])
    expect(said).toHaveLength(1)
  })
  it('skip rep advances the position', () => {
    // 100 s into rep 1 the runner presses Skip rep: 140 s were left, so skipMs is 140_000 from then on
    const state = { ...INITIAL_CUE_STATE, started: true, lastIntervalIndex: 0 }
    const r = cues(live(at(99)), live({ ...at(100), lastFix: { timestamp: T0 + 100_000, lat: 0, lon: 0, accuracy: 5, altitude: null, speed: 3 } }), plan, 'km', state, { units: 'km', now: T0 + 100_000, skipMs: 140_000 })
    expect(r.cues.map((c) => c.text)).toEqual(['Easy for two minutes.'])
    expect(r.state.lastIntervalIndex).toBe(1)
  })
  it('run/walk says walk for the rests', () => {
    const rw: RunPlan = { kind: 'run_walk', intervals: { reps: 3, workSec: 60, restSec: 60 } }
    const said = drive(rw, 'km', [frame(0.01, 3, 0), at(30), at(61), at(121), at(190), at(245), at(301)])
    expect(said).toEqual(['Run one minute, walk one minute, three times. Run: go.', 'Walk for one minute.', 'Rep two of three. Run for one minute.', 'Walk for one minute.', 'Last one. Run for one minute.', 'Run and walk done. Walk it out.'])
  })
})

describe('lap line', () => {
  it('says the lap number, its length and time', () => {
    expect(lapLine(2, 400, 92_000, 'km')).toBe('Lap two. Four hundred metres in one thirty-two.')
    expect(lapLine(1, 1000, 412_000, 'km')).toBe('Lap one. One kilometre in six fifty-two.')
  })
})

describe('voiceScript', () => {
  it('an easy 5 km in km, every km, reads as the sample script', () => {
    expect(voiceScript({ kind: 'easy', distanceM: 5000 }, 'km', 'km')).toEqual([
      { at: 'START', text: "Easy five kilometres. Settle in. If you can't talk, slow down." },
      { at: '1 KM', text: 'One kilometre in six fifty-two. Pace six fifty-two.' },
      { at: '2 KM', text: 'Two kilometres in thirteen thirty-eight. Pace six forty-nine.' },
      { at: '2.5 KM', text: 'Halfway. Hold this pace.' },
      { at: '4 KM', text: 'Four kilometres in twenty-seven oh eight. Pace six forty-seven. One to go.' },
      { at: '5 KM', text: 'Five kilometres in thirty-three fifty. Pace six forty-six. Easy run done. Walk it out.' },
      { at: 'GPS LOST', text: 'GPS lost. The clock is still running.', warn: true },
    ])
  })
  it('is empty when the voice is off', () => {
    expect(voiceScript({ kind: 'easy', distanceM: 5000 }, 'km', 'off')).toEqual([])
  })
  it('only alerts: no split rows', () => {
    const rows = voiceScript({ kind: 'easy', distanceM: 5000 }, 'km', 'alerts')
    expect(rows.map((r) => r.at)).toEqual(['START', '2.5 KM', '4 KM', '5 KM', 'GPS LOST'])
  })
  it('every 5 min', () => {
    const rows = voiceScript(null, 'km', 'time5')
    expect(rows.map((r) => r.at)).toEqual(['START', '5 MIN', '10 MIN', 'GPS LOST'])
    expect(rows[0].text).toBe('GPS locked. Go.')
  })
  it('in miles', () => {
    const rows = voiceScript({ kind: 'easy', distanceM: 5000 }, 'mi', 'km')
    expect(rows[1].at).toBe('1 MI')
    expect(rows[1].text.startsWith('One mile in')).toBe(true)
  })
  it('intervals', () => {
    const rows = voiceScript({ kind: 'intervals', intervals: { reps: 5, workSec: 240, restSec: 120 } }, 'km', 'km')
    expect(rows.map((r) => r.at)).toEqual(['START', 'EACH REST', 'REP 2', 'LAST REP', 'DONE', 'GPS LOST'])
  })
  it('a planned pace adds the pace row, in the runner\'s units', () => {
    const rows = voiceScript({ kind: 'easy', distanceM: 5000, paceRangeSecPerKm: [390, 420] }, 'km', 'km')
    expect(rows.find((r) => r.at === 'TOO FAST')?.text).toBe('A bit fast. Aim for six thirty to seven.')
  })
  it('every line of the script is what cues would say (same builders)', () => {
    const said = drive(easy5, 'km', [frame(0.01, 3, 0), frame(1, 412, 1), frame(2, 818, 2), frame(2.5, 1000, 2), frame(4, 1628, 4), frame(5, 2030, 5)])
    const script = voiceScript(easy5, 'km', 'km').map((r) => r.text)
    for (const line of said) expect(script).toContain(line)
  })
})
