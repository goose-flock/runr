// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Track codec: TrackPoint[] <-> compact bytes <-> base64 text.
 *
 * Column-major, delta + zigzag + LEB128 varints, nullable columns carry a presence bitmap. Quantisation:
 * lat/lon 1e-6 deg (about 11 cm), accuracy and altitude 0.1 m, distance 1 cm, time 1 ms. Measured on the
 * steady-5k fixture: about 13 bytes per point (an hour at 1 Hz is roughly 45 kB, 60 kB as base64), against
 * about 180 bytes per point as JSON.
 * Dependency-free so it runs on Hermes (no Buffer, no zlib) and in tests.
 *
 * Stored as base64 TEXT rather than a BLOB because the flock's blob sync moves rows as JSON.
 */
import type { TrackPoint } from './types'

export const TRACK_CODEC = 'rd1'
const MAGIC = [0x52, 0x44, 0x01] // "RD" v1

class Writer {
  bytes: number[] = []
  varint(n: number): void {
    let v = n
    while (v >= 0x80) {
      this.bytes.push((v % 0x80) | 0x80)
      v = Math.floor(v / 0x80)
    }
    this.bytes.push(v)
  }
  zigzag(n: number): void {
    this.varint(n >= 0 ? n * 2 : -n * 2 - 1)
  }
}

class Reader {
  pos = 0
  constructor(readonly b: Uint8Array) {}
  varint(): number {
    let result = 0
    let mul = 1
    for (;;) {
      if (this.pos >= this.b.length) throw new Error('Track data is truncated')
      const byte = this.b[this.pos++]
      result += (byte & 0x7f) * mul
      if (byte < 0x80) return result
      mul *= 0x80
    }
  }
  zigzag(): number {
    const n = this.varint()
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2
  }
  byte(): number {
    if (this.pos >= this.b.length) throw new Error('Track data is truncated')
    return this.b[this.pos++]
  }
}

function writeColumn(w: Writer, values: number[]): void {
  let prev = 0
  for (const v of values) {
    w.zigzag(v - prev)
    prev = v
  }
}

function readColumn(r: Reader, n: number): number[] {
  const out: number[] = []
  let prev = 0
  for (let i = 0; i < n; i++) {
    prev += r.zigzag()
    out.push(prev)
  }
  return out
}

function writeNullable(w: Writer, values: Array<number | null>): void {
  const bitmap = new Array(Math.ceil(values.length / 8)).fill(0)
  values.forEach((v, i) => {
    if (v !== null) bitmap[i >> 3] |= 1 << (i & 7)
  })
  w.bytes.push(...bitmap)
  writeColumn(w, values.filter((v): v is number => v !== null))
}

function readNullable(r: Reader, n: number): Array<number | null> {
  const bitmap: number[] = []
  for (let i = 0; i < Math.ceil(n / 8); i++) bitmap.push(r.byte())
  const present = (i: number): boolean => (bitmap[i >> 3] & (1 << (i & 7))) !== 0
  let count = 0
  for (let i = 0; i < n; i++) if (present(i)) count++
  const vals = readColumn(r, count)
  let k = 0
  return Array.from({ length: n }, (_, i) => (present(i) ? vals[k++] : null))
}

const q = (v: number, scale: number): number => Math.round(v * scale)
const qn = (v: number | null, scale: number): number | null => (v === null || !Number.isFinite(v) ? null : Math.round(v * scale))

export function encodeTrack(track: TrackPoint[]): Uint8Array {
  const w = new Writer()
  w.bytes.push(...MAGIC)
  w.varint(track.length)
  writeColumn(w, track.map((p) => p.timestamp))
  writeColumn(w, track.map((p) => q(p.lat, 1e6)))
  writeColumn(w, track.map((p) => q(p.lon, 1e6)))
  writeNullable(w, track.map((p) => qn(p.accuracy, 10)))
  writeNullable(w, track.map((p) => qn(p.altitude, 10)))
  writeColumn(w, track.map((p) => q(p.distanceM, 100)))
  // timestamp - movingMs only changes at pauses, so its deltas are almost all zero
  writeColumn(w, track.map((p) => p.timestamp - p.movingMs))
  writeColumn(w, track.map((p) => p.seg))
  writeNullable(w, track.map((p) => p.heartRate))
  writeNullable(w, track.map((p) => p.cadence))
  return Uint8Array.from(w.bytes)
}

export function decodeTrack(bytes: Uint8Array): TrackPoint[] {
  const r = new Reader(bytes)
  for (const m of MAGIC) if (r.byte() !== m) throw new Error('Not a Runr track (bad header)')
  const n = r.varint()
  const timestamp = readColumn(r, n)
  const lat = readColumn(r, n)
  const lon = readColumn(r, n)
  const accuracy = readNullable(r, n)
  const altitude = readNullable(r, n)
  const distance = readColumn(r, n)
  const moving = readColumn(r, n)
  const seg = readColumn(r, n)
  const hr = readNullable(r, n)
  const cad = readNullable(r, n)
  return timestamp.map((t, i) => ({
    timestamp: t,
    lat: lat[i] / 1e6,
    lon: lon[i] / 1e6,
    accuracy: accuracy[i] === null ? null : (accuracy[i] as number) / 10,
    altitude: altitude[i] === null ? null : (altitude[i] as number) / 10,
    distanceM: distance[i] / 100,
    movingMs: t - moving[i],
    seg: seg[i],
    heartRate: hr[i],
    cadence: cad[i],
  }))
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)]
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '='
    out += i + 2 < bytes.length ? B64[c & 63] : '='
  }
  return out
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '')
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const n = [0, 1, 2, 3].map((k) => (i + k < clean.length ? B64.indexOf(clean[i + k]) : -1))
    out.push((n[0] << 2) | (n[1] >> 4))
    if (n[2] >= 0) out.push(((n[1] & 15) << 4) | (n[2] >> 2))
    if (n[3] >= 0) out.push(((n[2] & 3) << 6) | n[3])
  }
  return Uint8Array.from(out)
}

export const encodeTrackText = (track: TrackPoint[]): string => toBase64(encodeTrack(track))
export const decodeTrackText = (text: string): TrackPoint[] => decodeTrack(fromBase64(text))
