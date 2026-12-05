// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Pure drawing maths for the route line: no map, no tiles. Equirectangular projection around the
 * mean latitude, fitted to a box, decimated, split into line / dotted (a GPS gap) / break (a pause) edges.
 */
import type { Gap, TrackPoint } from '../../engine/types'

export const MAX_POINTS = 600
export const MAX_POINTS_THUMB = 60

export interface RoutePoint {
  x: number
  y: number
}

export type EdgeKind = 'line' | 'dotted' | 'break'

export interface RouteGeometry {
  width: number
  height: number
  /** Projected, fitted, decimated points in drawing order. */
  points: RoutePoint[]
  /** `edges[i]` joins `points[i]` to `points[i + 1]`. */
  edges: EdgeKind[]
  /** Where the drawn line starts and ends (the eggs), null for an empty track. */
  start: RoutePoint | null
  end: RoutePoint | null
}

const R = 6_371_000
const rad = (d: number) => (d * Math.PI) / 180

/** Project to metres east/north of the first point, scaling longitude by cos(mean latitude) so a degree of longitude is as wide as it is on the ground. */
export function projectMetres(track: ReadonlyArray<{ lat: number; lon: number }>): Array<{ x: number; y: number }> {
  if (!track.length) return []
  const meanLat = track.reduce((a, p) => a + p.lat, 0) / track.length
  const k = Math.cos(rad(meanLat))
  const lat0 = track[0].lat
  const lon0 = track[0].lon
  // y grows downward on screen, so north is negative.
  return track.map((p) => ({ x: rad(p.lon - lon0) * k * R, y: -rad(p.lat - lat0) * R }))
}

/** At most `max` entries, always keeping the first and the last, evenly spaced in between. */
export function decimate<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max || max < 2) return items.length <= max ? [...items] : [items[0], items[items.length - 1]]
  const out: T[] = []
  const step = (items.length - 1) / (max - 1)
  for (let i = 0; i < max; i++) out.push(items[Math.round(i * step)])
  return out
}

function edgeBetween(a: TrackPoint, b: TrackPoint, gaps: readonly Gap[]): EdgeKind {
  if (a.seg !== b.seg) return 'break'
  for (const g of gaps) if (a.timestamp <= g.startedAt && b.timestamp >= g.endedAt) return 'dotted'
  return 'line'
}

/** Fit points into `width` x `height` with `pad` on every side, keeping the aspect ratio, centred. One point sits in the middle. */
export function fit(points: ReadonlyArray<{ x: number; y: number }>, width: number, height: number, pad: number): RoutePoint[] {
  if (!points.length) return []
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const w = maxX - minX
  const h = maxY - minY
  const availW = Math.max(1, width - 2 * pad)
  const availH = Math.max(1, height - 2 * pad)
  const scale = w === 0 && h === 0 ? 0 : Math.min(w === 0 ? Infinity : availW / w, h === 0 ? Infinity : availH / h)
  const offX = pad + (availW - w * scale) / 2
  const offY = pad + (availH - h * scale) / 2
  return points.map((p) => ({ x: offX + (p.x - minX) * scale, y: offY + (p.y - minY) * scale }))
}

export interface GeometryOptions {
  width: number
  height: number
  /** 16 on a full line, 4 on a thumbnail. */
  pad: number
  /** 600 on a full line, 60 on a thumbnail. */
  maxPoints: number
  /** `summary.quality.gaps`: edges that cross one are dotted. */
  gaps?: readonly Gap[]
}

/** The geometry of a track (already privacy-cut if it should be). Pure. */
export function routeGeometry(track: readonly TrackPoint[], o: GeometryOptions): RouteGeometry {
  if (!track.length) return { width: o.width, height: o.height, points: [], edges: [], start: null, end: null }
  const kept = decimate(track, o.maxPoints)
  const points = fit(projectMetres(kept), o.width, o.height, o.pad)
  const edges: EdgeKind[] = []
  for (let i = 0; i + 1 < kept.length; i++) edges.push(edgeBetween(kept[i], kept[i + 1], o.gaps ?? []))
  return { width: o.width, height: o.height, points, edges, start: points[0], end: points[points.length - 1] }
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** SVG path strings: one for the solid line (breaks start a new subpath), one for the dotted gaps, one for the stretches between segments (a pause)
 *  that the line does not claim, drawn faint and dotted so the line never looks broken. */
export function routePaths(g: RouteGeometry): { solid: string; dotted: string; faint: string } {
  let solid = ''
  let dotted = ''
  let faint = ''
  g.points.forEach((p, i) => {
    if (i === 0) return
    const a = g.points[i - 1]
    const e = g.edges[i - 1]
    if (e === 'line') solid += solid && lastEnd(solid) === `${r1(a.x)} ${r1(a.y)}` ? ` L${r1(p.x)} ${r1(p.y)}` : ` M${r1(a.x)} ${r1(a.y)} L${r1(p.x)} ${r1(p.y)}`
    else if (e === 'dotted') dotted += ` M${r1(a.x)} ${r1(a.y)} L${r1(p.x)} ${r1(p.y)}`
    else faint += ` M${r1(a.x)} ${r1(a.y)} L${r1(p.x)} ${r1(p.y)}`
  })
  return { solid: solid.trim(), dotted: dotted.trim(), faint: faint.trim() }
}

function lastEnd(path: string): string {
  const m = /([-\d.]+) ([-\d.]+)$/.exec(path)
  return m ? `${m[1]} ${m[2]}` : ''
}
