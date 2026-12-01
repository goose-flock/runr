// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeTrack, decodeTrackText, encodeTrack, encodeTrackText, fromBase64, toBase64 } from './codec'
import type { TrackPoint } from './types'
import type { Trace } from '../testing/traces'
import { runTrace } from '../testing/helpers'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures')
const pt = (o: Partial<TrackPoint> = {}): TrackPoint => ({ timestamp: 1_792_308_600_000, lat: 0.4268, lon: 0.1025, accuracy: 5.5, altitude: 82.3, distanceM: 12.34, movingMs: 4000, seg: 0, heartRate: 150, cadence: 168, ...o })

describe('track codec', () => {
  it('round-trips points exactly at the stated quantisation, nulls and negatives included', () => {
    const track = [
      pt(),
      pt({ timestamp: 1_792_308_601_000, lat: 0.42681, lon: -0.1025, accuracy: null, altitude: -3.4, distanceM: 15.5, movingMs: 5000, heartRate: null, cadence: null }),
      pt({ timestamp: 1_792_308_602_500, lat: -10.5, lon: 150.25, altitude: null, distanceM: 19.01, movingMs: 6500, seg: 1, heartRate: 0 as unknown as number }),
    ]
    const back = decodeTrack(encodeTrack(track))
    expect(back[0]).toEqual(track[0])
    expect(back[1]).toEqual(track[1])
    expect(back[2].lat).toBeCloseTo(-10.5, 6)
    expect(back[2].altitude).toBeNull()
    expect(back[2].seg).toBe(1)
    expect(back).toHaveLength(3)
  })
  it('an empty track is a header and a zero', () => {
    expect(decodeTrack(encodeTrack([]))).toEqual([])
    expect(encodeTrack([]).length).toBeLessThan(12)
  })
  it('keeps every fixture track within 1 cm / 0.2 m of the original', () => {
    for (const name of ['steady-5k', 'stop-and-go-city', 'tunnel']) {
      const t = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as Trace
      const { finished } = runTrace(t)
      const back = decodeTrackText(encodeTrackText(finished.track))
      expect(back).toHaveLength(finished.track.length)
      back.forEach((p, i) => {
        const o = finished.track[i]
        expect(p.timestamp).toBe(o.timestamp)
        expect(Math.abs(p.lat - o.lat)).toBeLessThan(1e-6)
        expect(Math.abs(p.distanceM - o.distanceM)).toBeLessThanOrEqual(0.005 + 1e-9)
        expect(p.movingMs).toBe(o.movingMs)
        expect(p.seg).toBe(o.seg)
        expect(p.heartRate).toBe(o.heartRate)
        if (o.altitude !== null) expect(Math.abs((p.altitude as number) - o.altitude)).toBeLessThanOrEqual(0.05 + 1e-9)
      })
    }
  })
  it('is at least 10 times smaller than JSON on a real-shaped run', () => {
    const t = JSON.parse(readFileSync(join(dir, 'steady-5k.json'), 'utf8')) as Trace
    const { finished } = runTrace(t)
    const json = JSON.stringify(finished.track).length
    const bytes = encodeTrack(finished.track).length
    expect(bytes * 10).toBeLessThan(json)
    expect(bytes / finished.track.length).toBeLessThan(15)
  })
  it('rejects garbage and truncation with a clear error instead of returning nonsense', () => {
    expect(() => decodeTrack(Uint8Array.from([1, 2, 3, 4]))).toThrow(/bad header/)
    const good = encodeTrack([pt(), pt({ timestamp: 1_792_308_601_000, distanceM: 20 })])
    expect(() => decodeTrack(good.subarray(0, good.length - 5))).toThrow(/truncated/)
  })
  it('handles timestamps beyond 32 bits (varints are arithmetic, not bitwise)', () => {
    const big = pt({ timestamp: 4_102_444_800_000 })
    expect(decodeTrack(encodeTrack([big]))[0].timestamp).toBe(4_102_444_800_000)
  })
})

describe('base64', () => {
  it('matches the standard vectors', () => {
    const enc = (s: string): string => toBase64(new TextEncoder().encode(s))
    expect(enc('')).toBe('')
    expect(enc('f')).toBe('Zg==')
    expect(enc('fo')).toBe('Zm8=')
    expect(enc('foo')).toBe('Zm9v')
    expect(enc('foobar')).toBe('Zm9vYmFy')
  })
  it('round-trips every byte value and every length remainder', () => {
    for (const n of [0, 1, 2, 3, 4, 255, 256, 1000]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256)
      expect(fromBase64(toBase64(b))).toEqual(b)
    }
  })
  it('agrees with Node on random data', () => {
    const b = Uint8Array.from({ length: 777 }, (_, i) => (i * 131 + 7) % 256)
    expect(toBase64(b)).toBe(Buffer.from(b).toString('base64'))
  })
})
