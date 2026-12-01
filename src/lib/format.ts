// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Display formatters. Pure. Numbers only: the unit word is drawn separately in a
 * smaller size (`unitsLabel`, `paceUnitLabel`). `null` and non-finite inputs give the empty-figure form.
 */

export type Units = 'km' | 'mi'

export const METRES_PER_MILE = 1609.344
export const NO_PACE = '–:––'

/** Metres in the runner's unit. */
export function toUnits(m: number, units: Units): number {
  return units === 'mi' ? m / METRES_PER_MILE : m / 1000
}

/** "KM" or "MI" (labels are uppercased by the kit anyway). */
export function unitsLabel(units: Units): string {
  return units === 'mi' ? 'MI' : 'KM'
}

/** "/KM" or "/MI". */
export function paceUnitLabel(units: Units): string {
  return units === 'mi' ? '/MI' : '/KM'
}

/** Distance as a figure: two decimals under 100 (5.02, 15.80), one from 100 up. "0.00" for zero or bad input. */
export function fmtDistance(m: number | null | undefined, units: Units): string {
  if (m === null || m === undefined || !Number.isFinite(m) || m <= 0) return '0.00'
  const v = toUnits(m, units)
  return v >= 100 ? v.toFixed(1) : v.toFixed(2)
}

/** Pace per km or mile as "6:42"; `–:––` for null, zero, negative or absurd (over 99:59). Input is always sec per km. */
export function fmtPace(secPerKm: number | null | undefined, units: Units): string {
  if (secPerKm === null || secPerKm === undefined || !Number.isFinite(secPerKm) || secPerKm <= 0) return NO_PACE
  const sec = Math.round(units === 'mi' ? secPerKm * (METRES_PER_MILE / 1000) : secPerKm)
  if (sec > 99 * 60 + 59) return NO_PACE
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

/** The ticking figure: "29:21", "1:48:40", "0:00". Rounds down to the second (a clock never runs ahead). */
export function fmtClock(ms: number | null | undefined): string {
  const total = ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0 ? 0 : Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/** Words for a length of time: "45 s", "31 min", "1 h 48 min", "2 h". Minutes round to the nearest. */
export function fmtDuration(ms: number | null | undefined): string {
  const total = ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0 ? 0 : Math.round(ms / 1000)
  if (total < 60) return `${total} s`
  const mins = Math.round(total / 60)
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const

/** `tzOffsetMin` is minutes east of UTC (the device zone: `-new Date().getTimezoneOffset()`). */
function local(ms: number, tzOffsetMin: number): Date {
  return new Date(ms + tzOffsetMin * 60_000)
}

/** "SUN 22 NOV" (day of week, day, month), in the device zone. */
export function fmtDay(ms: number, tzOffsetMin = 0): string {
  const d = local(ms, tzOffsetMin)
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** "11:42 AM" in the device zone. */
export function fmtTimeOfDay(ms: number, tzOffsetMin = 0): string {
  const d = local(ms, tzOffsetMin)
  const h = d.getUTCHours()
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** The device zone in minutes east of UTC. */
export function deviceTzOffsetMin(at: number = Date.now()): number {
  return -new Date(at).getTimezoneOffset()
}
