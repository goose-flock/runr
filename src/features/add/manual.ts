// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Enter a run by hand: parsing and validation, pure. */
import type { Feel } from '../../data/repo/run'
import { METRES_PER_MILE, type Units } from '../../lib/format'

export interface ManualInput {
  /** YYYY-MM-DD, the device's local day. */
  date: string
  /** HH:MM, 24 hour, local. */
  time: string
  /** In the runner's unit. A comma is fine. */
  distance: string
  /** "31:02", "1:48:40", or minutes ("45"). */
  duration: string
  feel?: Feel | null
}

export type ManualField = 'date' | 'time' | 'distance' | 'duration'

export type ManualResult =
  | { ok: true; value: { startedAt: number; distanceM: number; movingMs: number; feel: Feel | null } }
  | { ok: false; errors: Partial<Record<ManualField, string>> }

export const MAX_DISTANCE_KM = 300
const MAX_DURATION_MS = 100 * 3_600_000

const p2 = (n: number) => String(n).padStart(2, '0')

/** Today's date and the time now, in the device zone, for the form's first values. */
export function prefill(now: number, tzOffsetMin: number): { date: string; time: string } {
  const d = new Date(now + tzOffsetMin * 60_000)
  return { date: `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`, time: `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` }
}

/** "31:02" -> 1 862 000 ms; "1:48:40"; a plain number is minutes. Null for anything else or zero. */
export function parseDuration(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!t) return null
  const parts = t.split(':')
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null
  const nums = parts.map(Number)
  let sec: number
  if (nums.length === 1) sec = nums[0] * 60
  else if (nums.length === 2) sec = nums[0] * 60 + nums[1]
  else sec = nums[0] * 3600 + nums[1] * 60 + nums[2]
  if (nums.length >= 2 && nums[nums.length - 1] >= 60) return null
  if (nums.length === 3 && nums[1] >= 60) return null
  const ms = Math.round(sec * 1000)
  return ms > 0 ? ms : null
}

export function parseDistanceM(text: string, units: Units): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(t) && !/^\.\d+$/.test(t)) return null
  const v = Number(t)
  return v > 0 ? v * (units === 'mi' ? METRES_PER_MILE : 1000) : null
}

/** The local day and time as epoch ms, or null for a date that does not exist (31 Feb) or a time that is not HH:MM. */
export function parseLocal(date: string, time: string, tzOffsetMin: number): number | null {
  const d = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date.trim())
  const t = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!d || !t) return null
  const [y, mo, da, h, mi] = [Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2])]
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null
  const utc = Date.UTC(y, mo - 1, da, h, mi)
  const back = new Date(utc)
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== da) return null
  return utc - tzOffsetMin * 60_000
}

/** Validate the form. Inline messages, one per field; distance over 0 and under 300 km, time over 0, not in the future. */
export function parseManual(input: ManualInput, units: Units, tzOffsetMin: number, now: number): ManualResult {
  const errors: Partial<Record<ManualField, string>> = {}
  const startedAt = parseLocal(input.date, input.time, tzOffsetMin)
  if (parseLocal(input.date, '00:00', tzOffsetMin) === null) errors.date = 'Use a real date, like 2026-11-22.'
  else if (startedAt === null) errors.time = 'Use the time as 07:30.'
  else if (startedAt > now + 60_000) errors.time = "That time hasn't happened yet."
  const distanceM = parseDistanceM(input.distance, units)
  if (distanceM === null) errors.distance = 'Enter a distance over 0.'
  else if (distanceM >= MAX_DISTANCE_KM * 1000) errors.distance = `A run is under ${MAX_DISTANCE_KM} km.`
  const movingMs = parseDuration(input.duration)
  if (movingMs === null) errors.duration = 'Enter the time as 31:02 or 1:48:40.'
  else if (movingMs > MAX_DURATION_MS) errors.duration = 'That is longer than a run can be.'
  if (Object.keys(errors).length || startedAt === null || distanceM === null || movingMs === null) return { ok: false, errors }
  return { ok: true, value: { startedAt, distanceM, movingMs, feel: input.feel ?? null } }
}

/** "Save run · 5.0 km" while the distance parses, else just "Save run". */
export function saveFigure(distanceText: string, units: Units): string {
  const m = parseDistanceM(distanceText, units)
  if (m === null) return 'Save run'
  const v = m / (units === 'mi' ? METRES_PER_MILE : 1000)
  return `Save run · ${v.toFixed(1)} ${units}`
}
