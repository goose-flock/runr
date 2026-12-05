// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { TrackPoint } from '../../engine/types'
import { cutEnds, lineHidden } from './privacy'
import { decimate, fit, MAX_POINTS, MAX_POINTS_THUMB, projectMetres, routeGeometry, routePaths } from './project'

const T0 = 1_700_000_000_000

/** A track along a bearing: one point per `stepM` metres, one per `stepM / 3` seconds at 3 m/s. */
function track(n: number, stepM: number, o: { lat?: number; lon?: number; dLat?: number; dLon?: number; seg?: (i: number) => number } = {}): TrackPoint[] {
  return Array.from({ length: n }, (_, i) => ({
    timestamp: T0 + Math.round((i * stepM) / 3) * 1000,
    lat: (o.lat ?? 0.5) + (o.dLat ?? 0.00009) * i,
    lon: (o.lon ?? 0.5) + (o.dLon ?? 0) * i,
    accuracy: 5,
    altitude: null,
    distanceM: i * stepM,
    movingMs: Math.round((i * stepM) / 3) * 1000,
    seg: o.seg ? o.seg(i) : 0,
    heartRate: null,
    cadence: null,
  }))
}

describe('cutEnds (privacy zone)', () => {
  const t = track(101, 10) // 1000 m, a point every 10 m

  it('drops the first and last 200 m of cumulative distance', () => {
    const cut = cutEnds(t, 200)
    expect(cut[0].distanceM).toBe(200)
    expect(cut[cut.length - 1].distanceM).toBe(800)
    expect(cut).toHaveLength(61)
  })

  it('zone off returns every point', () => {
    expect(cutEnds(t, 0)).toBe(t)
  })

  it('a run shorter than twice the cut comes back empty', () => {
    expect(cutEnds(track(31, 10), 200)).toEqual([])
  })

  it('an empty track stays empty', () => {
    expect(cutEnds([], 200)).toEqual([])
  })

  it('a run under 1 km draws no line with the zone on, and a run over 1 km does', () => {
    expect(lineHidden(999, 200)).toBe(true)
    expect(lineHidden(1000, 200)).toBe(false)
    expect(lineHidden(500, 0)).toBe(false)
  })
})

describe('projection', () => {
  it('at the equator a degree of longitude is as long as a degree of latitude', () => {
    const [a, b, c] = projectMetres([
      { lat: 0, lon: 0 },
      { lat: 0, lon: 0.01 },
      { lat: 0.01, lon: 0 },
    ])
    expect(a).toEqual({ x: 0, y: -0 })
    expect(b.x).toBeCloseTo(-c.y, 0)
    expect(b.x).toBeGreaterThan(1100)
  })

  it('at 60 degrees north a degree of longitude is half as long', () => {
    const [, east, north] = projectMetres([
      { lat: 60, lon: 0 },
      { lat: 60, lon: 0.01 },
      { lat: 60.01, lon: 0 },
    ])
    // the mean latitude of the three points is 60.0033, so the scale is a hair under cos(60)
    expect(east.x / -north.y).toBeCloseTo(0.5, 2)
  })

  it('north is up: y falls as latitude rises', () => {
    const [a, b] = projectMetres([
      { lat: 0.5, lon: 0.5 },
      { lat: 0.501, lon: 0.5 },
    ])
    expect(b.y).toBeLessThan(a.y)
  })

  it('fit keeps the aspect ratio, pads and centres', () => {
    const pts = fit([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }], 200, 200, 16)
    expect(pts[0].x).toBeCloseTo(16)
    expect(pts[1].x).toBeCloseTo(184)
    expect(pts[2].y - pts[1].y).toBeCloseTo(84)
    // centred vertically: 84 px tall inside 168 px of room
    expect(pts[0].y).toBeCloseTo(16 + (168 - 84) / 2)
  })

  it('a single point sits in the middle of the box', () => {
    const g = routeGeometry(track(1, 10), { width: 100, height: 60, pad: 4, maxPoints: MAX_POINTS })
    expect(g.points).toEqual([{ x: 50, y: 30 }])
    expect(g.start).toEqual(g.end)
    expect(g.edges).toEqual([])
  })

  it('a straight line fills the width and sits at mid height', () => {
    const g = routeGeometry(track(50, 10, { dLat: 0, dLon: 0.0001 }), { width: 200, height: 100, pad: 10, maxPoints: MAX_POINTS })
    expect(g.points[0].x).toBeCloseTo(10)
    expect(g.points[g.points.length - 1].x).toBeCloseTo(190)
    expect(g.points.every((p) => Math.abs(p.y - 50) < 0.001)).toBe(true)
  })

  it('an empty track has no geometry', () => {
    const g = routeGeometry([], { width: 100, height: 100, pad: 4, maxPoints: 60 })
    expect(g.points).toEqual([])
    expect(g.start).toBeNull()
  })
})

describe('decimation caps', () => {
  const long = track(5000, 5)

  it('a full line keeps at most 600 points, first and last included', () => {
    const g = routeGeometry(long, { width: 300, height: 300, pad: 16, maxPoints: MAX_POINTS })
    expect(g.points).toHaveLength(600)
    expect(g.edges).toHaveLength(599)
  })

  it('a thumbnail keeps at most 60', () => {
    const g = routeGeometry(long, { width: 96, height: 64, pad: 4, maxPoints: MAX_POINTS_THUMB })
    expect(g.points).toHaveLength(60)
  })

  it('a short track is left as it is', () => {
    expect(decimate([1, 2, 3], 60)).toEqual([1, 2, 3])
    const d = decimate(Array.from({ length: 1000 }, (_, i) => i), 5)
    expect(d[0]).toBe(0)
    expect(d[4]).toBe(999)
    expect(d).toHaveLength(5)
  })
})

describe('gaps and pauses', () => {
  const t = track(11, 10)

  it('an edge that spans a GPS gap is dotted, the rest are solid', () => {
    // points 4 and 5 are 3.3 s apart; a gap between them
    const gap = { startedAt: t[4].timestamp, endedAt: t[5].timestamp, bridgedM: 10 }
    const g = routeGeometry(t, { width: 100, height: 100, pad: 4, maxPoints: MAX_POINTS, gaps: [gap] })
    expect(g.edges.filter((e) => e === 'dotted')).toHaveLength(1)
    expect(g.edges[4]).toBe('dotted')
    const paths = routePaths(g)
    expect(paths.dotted.startsWith('M')).toBe(true)
    expect(paths.solid).toContain('L')
  })

  it('a pause (a new segment) breaks the line instead of joining across the stop', () => {
    const g = routeGeometry(track(11, 10, { seg: (i) => (i < 6 ? 0 : 1) }), { width: 100, height: 100, pad: 4, maxPoints: MAX_POINTS })
    expect(g.edges[5]).toBe('break')
    const { solid, faint } = routePaths(g)
    expect(solid.match(/M/g)).toHaveLength(2)
    // the stretch across the stop is drawn faint and dotted, so the line never looks broken
    expect(faint.match(/M/g)).toHaveLength(1)
  })

  it('an unbroken run is one subpath', () => {
    const { solid } = routePaths(routeGeometry(t, { width: 100, height: 100, pad: 4, maxPoints: MAX_POINTS }))
    expect(solid.match(/M/g)).toHaveLength(1)
    expect(routePaths(routeGeometry(t, { width: 100, height: 100, pad: 4, maxPoints: MAX_POINTS })).faint).toBe('')
  })
})
