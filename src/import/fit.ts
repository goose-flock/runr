// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Dependency-free FIT reader for run activities (Garmin FIT SDK file layout): file header, definition and data
 * messages in either byte order, compressed-timestamp headers, developer fields (skipped), CRC check, chained files.
 * Reads only what a run needs: record (20) and session (18) messages. Everything else is skipped by size.
 * Hostile input cannot loop or over-read: every read is bounds-checked and the message count is capped.
 */
import type { Sample } from '../engine/types'
import { ImportError, type DeclaredTotals, type ImportedActivity } from './types'

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31)
const SEMICIRCLE = 180 / 2 ** 31
const MAX_MESSAGES = 5_000_000

interface FieldDef {
  num: number
  size: number
  base: number
}
interface MsgDef {
  global: number
  little: boolean
  fields: FieldDef[]
  devBytes: number
}

const BASE_SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 1, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1, 14: 8, 15: 8, 16: 8 }

export function crc16(bytes: Uint8Array, from: number, to: number): number {
  const T = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400]
  let crc = 0
  for (let i = from; i < to; i++) {
    const b = bytes[i]
    let tmp = T[crc & 0xf]
    crc = (crc >> 4) & 0x0fff
    crc = crc ^ tmp ^ T[b & 0xf]
    tmp = T[crc & 0xf]
    crc = (crc >> 4) & 0x0fff
    crc = crc ^ tmp ^ T[(b >> 4) & 0xf]
  }
  return crc
}

/** Read one numeric field value (first element of an array); null for the base type's "invalid" marker. */
function readValue(dv: DataView, off: number, f: FieldDef, little: boolean): number | null {
  const bs = BASE_SIZE[f.base & 0x1f]
  if (bs === undefined || f.size < bs) return null
  switch (f.base & 0x1f) {
    case 0:
    case 2:
    case 13: {
      const v = dv.getUint8(off)
      return v === 0xff ? null : v
    }
    case 1: {
      const v = dv.getInt8(off)
      return v === 0x7f ? null : v
    }
    case 3: {
      const v = dv.getInt16(off, little)
      return v === 0x7fff ? null : v
    }
    case 4: {
      const v = dv.getUint16(off, little)
      return v === 0xffff ? null : v
    }
    case 5: {
      const v = dv.getInt32(off, little)
      return v === 0x7fffffff ? null : v
    }
    case 6: {
      const v = dv.getUint32(off, little)
      return v === 0xffffffff ? null : v
    }
    case 8: {
      const v = dv.getFloat32(off, little)
      return Number.isFinite(v) ? v : null
    }
    case 9: {
      const v = dv.getFloat64(off, little)
      return Number.isFinite(v) ? v : null
    }
    case 10: {
      const v = dv.getUint8(off)
      return v === 0 ? null : v
    }
    case 11: {
      const v = dv.getUint16(off, little)
      return v === 0 ? null : v
    }
    case 12: {
      const v = dv.getUint32(off, little)
      return v === 0 ? null : v
    }
    default:
      return null // strings and 64-bit types are not needed
  }
}

interface RawRecord {
  ts: number | null
  lat: number | null
  lon: number | null
  alt: number | null
  hr: number | null
  cad: number | null
  dist: number | null
  speed: number | null
}

export function parseFit(bytes: Uint8Array): ImportedActivity {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const warnings: string[] = []
  const records: RawRecord[] = []
  const sessions: Array<{ sport: number | null; start: number | null; timer: number | null; dist: number | null; ascent: number | null; descent: number | null; cad: number | null }> = []
  let pos = 0
  let files = 0
  let messages = 0

  while (pos + 12 <= bytes.length) {
    const headerSize = bytes[pos]
    if (headerSize !== 12 && headerSize !== 14) break
    if (String.fromCharCode(bytes[pos + 8], bytes[pos + 9], bytes[pos + 10], bytes[pos + 11]) !== '.FIT') {
      if (files === 0) throw new ImportError('Not a FIT file')
      break
    }
    const dataSize = dv.getUint32(pos + 4, true)
    const dataStart = pos + headerSize
    const dataEnd = dataStart + dataSize
    if (dataEnd + 2 > bytes.length) {
      warnings.push('FIT file is truncated; used what was readable')
    } else {
      const stored = dv.getUint16(dataEnd, true)
      if (stored !== 0 && stored !== crc16(bytes, pos, dataEnd)) warnings.push('FIT checksum does not match; the file may be damaged')
    }
    files++

    const defs = new Map<number, MsgDef>()
    let p = dataStart
    const end = Math.min(dataEnd, bytes.length)
    let lastTs = 0
    while (p < end) {
      if (++messages > MAX_MESSAGES) throw new ImportError('FIT file has too many messages')
      const h = bytes[p++]
      let local: number
      let compressedOffset: number | null = null
      if (h & 0x80) {
        local = (h >> 5) & 0x3
        compressedOffset = h & 0x1f
      } else {
        local = h & 0x0f
      }
      if (!(h & 0x80) && h & 0x40) {
        // definition
        if (p + 5 > end) break
        const little = bytes[p + 1] === 0
        const global = dv.getUint16(p + 2, little)
        const nf = bytes[p + 4]
        p += 5
        if (p + nf * 3 > end) break
        const fields: FieldDef[] = []
        for (let i = 0; i < nf; i++) fields.push({ num: bytes[p + i * 3], size: bytes[p + i * 3 + 1], base: bytes[p + i * 3 + 2] })
        p += nf * 3
        let devBytes = 0
        if (h & 0x20) {
          if (p >= end) break
          const nd = bytes[p++]
          if (p + nd * 3 > end) break
          for (let i = 0; i < nd; i++) devBytes += bytes[p + i * 3 + 1]
          p += nd * 3
        }
        defs.set(local, { global, little, fields, devBytes })
        continue
      }
      const def = defs.get(local)
      if (!def) throw new ImportError('FIT data message without a definition')
      const size = def.fields.reduce((a, f) => a + f.size, 0) + def.devBytes
      if (p + size > end) break
      const vals = new Map<number, number | null>()
      if (def.global === 20 || def.global === 18) {
        let o = p
        for (const f of def.fields) {
          vals.set(f.num, readValue(dv, o, f, def.little))
          o += f.size
        }
      }
      p += size

      if (compressedOffset !== null) {
        // 5-bit rolling offset on top of the last full timestamp
        const base = lastTs - (lastTs & 0x1f)
        let ts = base + compressedOffset
        if (compressedOffset < (lastTs & 0x1f)) ts += 0x20
        lastTs = ts
        if (def.global === 20) vals.set(253, ts)
      } else if (vals.get(253) != null) {
        lastTs = vals.get(253) as number
      }

      if (def.global === 20) {
        const alt = vals.get(78) ?? vals.get(2) ?? null
        const speed = vals.get(73) ?? vals.get(6) ?? null
        records.push({
          ts: vals.get(253) ?? null,
          lat: vals.get(0) ?? null,
          lon: vals.get(1) ?? null,
          alt: alt === null ? null : alt / 5 - 500,
          hr: vals.get(3) ?? null,
          cad: vals.get(4) ?? null,
          dist: vals.get(5) ?? null,
          speed: speed === null ? null : speed / 1000,
        })
      } else if (def.global === 18) {
        sessions.push({
          sport: vals.get(5) ?? null,
          start: vals.get(2) ?? null,
          timer: vals.get(8) ?? null,
          dist: vals.get(9) ?? null,
          ascent: vals.get(22) ?? null,
          descent: vals.get(23) ?? null,
          cad: vals.get(18) ?? null,
        })
      }
    }
    pos = dataEnd + 2
  }
  if (files === 0) throw new ImportError('Not a FIT file')

  const runSessions = sessions.filter((s) => s.sport === null || s.sport === 1)
  if (sessions.length && !runSessions.length) throw new ImportError('FIT file is not a running activity')
  if (runSessions.length > 1) warnings.push('FIT file holds several sessions; imported them as one run')

  const samples: Sample[] = []
  let noPos = 0
  for (const r of records) {
    if (r.ts === null || r.lat === null || r.lon === null) {
      noPos++
      continue
    }
    samples.push({
      timestamp: FIT_EPOCH_MS + r.ts * 1000,
      lat: r.lat * SEMICIRCLE,
      lon: r.lon * SEMICIRCLE,
      accuracy: null,
      altitude: r.alt,
      speed: r.speed,
      heartRate: r.hr,
      cadence: r.cad === null ? null : r.cad * 2, // FIT run cadence is strides per minute (one foot)
    })
  }
  if (noPos) warnings.push(`${noPos} records without a position were skipped`)
  samples.sort((a, b) => a.timestamp - b.timestamp)

  const sum = (f: (s: (typeof sessions)[number]) => number | null): number => runSessions.reduce((a, s) => a + (f(s) ?? 0), 0)
  const distanceM = sum((s) => (s.dist === null ? null : s.dist / 100))
  const movingMs = sum((s) => (s.timer === null ? null : s.timer))
  const ascent = sum((s) => s.ascent)
  const descent = sum((s) => s.descent)
  const cads = runSessions.map((s) => s.cad).filter((c): c is number => c !== null)
  const declared: DeclaredTotals = {
    ...(distanceM > 0 ? { distanceM } : {}),
    ...(movingMs > 0 ? { movingMs } : {}),
    ...(runSessions.some((s) => s.ascent !== null) ? { elevationGainM: ascent } : {}),
    ...(runSessions.some((s) => s.descent !== null) ? { elevationLossM: descent } : {}),
    ...(cads.length ? { cadence: Math.round((cads.reduce((a, b) => a + b, 0) / cads.length) * 2) } : {}),
  }
  const startRaw = runSessions.find((s) => s.start !== null)?.start ?? null
  const startedAt = startRaw !== null ? FIT_EPOCH_MS + startRaw * 1000 : (samples[0]?.timestamp ?? null)
  if (samples.length < 2 && !(declared.distanceM && declared.movingMs)) throw new ImportError('FIT file has no positions and no totals')
  if (startedAt === null) throw new ImportError('FIT file has no start time')
  if (samples.length < 2) warnings.push('No GPS track in this activity (treadmill?); kept the totals only')
  return { format: 'fit', name: null, sport: 'running', startedAt, samples: samples.length >= 2 ? samples : [], declared, warnings }
}
