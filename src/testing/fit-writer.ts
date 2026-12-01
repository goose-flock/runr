// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Builds small FIT files for the importer tests (the layout from the FIT SDK; not a general encoder). */
import { crc16 } from '../import/fit'

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31)
const SEMI = 2 ** 31 / 180

export interface FitRecordIn {
  t: number
  lat: number
  lon: number
  alt?: number
  hr?: number
  cad?: number
  speed?: number
  /** Leave the position out (treadmill record). */
  noPosition?: boolean
}

export interface FitOptions {
  records: FitRecordIn[]
  session?: { startMs: number; timerMs: number; distanceM: number; ascentM?: number; descentM?: number; sport?: number; cadence?: number }
  bigEndian?: boolean
  /** Encode every other record with a compressed-timestamp header (needs 1 s steps). */
  compressed?: boolean
  /** Put a developer-data field into each record definition. */
  developerField?: boolean
  corruptCrc?: boolean
  truncate?: number
}

class Buf {
  b: number[] = []
  constructor(private le: boolean) {}
  u8(v: number): void { this.b.push(v & 0xff) }
  u16(v: number): void {
    if (this.le) this.b.push(v & 0xff, (v >> 8) & 0xff)
    else this.b.push((v >> 8) & 0xff, v & 0xff)
  }
  u32(v: number): void {
    const x = v >>> 0
    if (this.le) this.b.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff)
    else this.b.push((x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff)
  }
  s32(v: number): void { this.u32(v | 0) }
}

export function buildFit(o: FitOptions): Uint8Array {
  const le = !o.bigEndian
  const body = new Buf(le)
  const def = (local: number, global: number, fields: Array<[number, number, number]>, dev = false): void => {
    body.u8(0x40 | (dev ? 0x20 : 0) | local)
    body.u8(0)
    body.u8(le ? 0 : 1)
    body.u16(global)
    body.u8(fields.length)
    for (const [n, s, t] of fields) { body.u8(n); body.u8(s); body.u8(t) }
    if (dev) { body.u8(1); body.u8(0); body.u8(4); body.u8(0) } // one developer field: index 0, size 4
  }
  // file_id (0): type activity
  def(0, 0, [[0, 1, 0]])
  body.u8(0); body.u8(4)
  // record (20)
  const recFields: Array<[number, number, number]> = [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [2, 2, 0x84], [3, 1, 2], [4, 1, 2], [6, 2, 0x84]]
  def(1, 20, recFields, o.developerField)
  // Compressed-timestamp records need their own definition without the timestamp field.
  if (o.compressed) def(3, 20, recFields.slice(1))
  let prevRel = -1000
  o.records.forEach((r, i) => {
    const rel = Math.round((r.t - FIT_EPOCH_MS) / 1000)
    const compressed = o.compressed && i % 2 === 1 && rel - prevRel === 1 && !o.developerField
    // Compressed headers carry only the time offset; every other record is a full one so the offset has a base.
    body.u8(compressed ? 0x80 | (3 << 5) | (rel & 0x1f) : 1)
    if (!compressed) body.u32(rel)
    body.s32(r.noPosition ? 0x7fffffff : Math.round(r.lat * SEMI))
    body.s32(r.noPosition ? 0x7fffffff : Math.round(r.lon * SEMI))
    body.u16(r.alt === undefined ? 0xffff : Math.round((r.alt + 500) * 5))
    body.u8(r.hr ?? 0xff)
    body.u8(r.cad ?? 0xff)
    body.u16(r.speed === undefined ? 0xffff : Math.round(r.speed * 1000))
    if (o.developerField) body.u32(0xdeadbeef)
    prevRel = rel
  })
  if (o.session) {
    const s = o.session
    def(2, 18, [[253, 4, 0x86], [2, 4, 0x86], [5, 1, 0], [8, 4, 0x86], [9, 4, 0x86], [22, 2, 0x84], [23, 2, 0x84], [18, 1, 2]])
    body.u8(2)
    body.u32(Math.round((s.startMs + s.timerMs - FIT_EPOCH_MS) / 1000))
    body.u32(Math.round((s.startMs - FIT_EPOCH_MS) / 1000))
    body.u8(s.sport ?? 1)
    body.u32(s.timerMs)
    body.u32(Math.round(s.distanceM * 100))
    body.u16(s.ascentM ?? 0xffff)
    body.u16(s.descentM ?? 0xffff)
    body.u8(s.cadence ?? 0xff)
  }
  const data = body.b
  const head = new Buf(true)
  head.u8(14); head.u8(0x20); head.u16(2132); head.u32(data.length)
  head.b.push(0x2e, 0x46, 0x49, 0x54)
  const headNoCrc = head.b.slice()
  const hcrc = crc16(Uint8Array.from(headNoCrc), 0, headNoCrc.length)
  head.u16(hcrc)
  const all = Uint8Array.from([...head.b, ...data])
  const crc = crc16(all, 0, all.length)
  const out = Uint8Array.from([...all, crc & 0xff, o.corruptCrc ? ((crc >> 8) ^ 0xff) & 0xff : (crc >> 8) & 0xff])
  return o.truncate ? out.subarray(0, out.length - o.truncate) : out
}
