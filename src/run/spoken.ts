// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Units } from '../lib/format'
import { METRES_PER_MILE } from '../lib/format'

/**
 * Numbers as words for TTS: "six fifty-two", "thirteen thirty-eight", "twenty-seven oh eight",
 * "five kilometres". Pure. Written out because a speech engine reads "6:52" as a time of day and "0.78" as a decimal.
 */

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** A whole number as words, 0 to 999,999 ("two hundred five", "forty-two"). Negative, fractional and absurd input is rounded or clamped. */
export function spokenNumber(n: number): string {
  const v = Math.min(999_999, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)))
  if (v < 20) return ONES[v]
  if (v < 100) return TENS[Math.floor(v / 10)] + (v % 10 ? `-${ONES[v % 10]}` : '')
  if (v < 1000) return `${ONES[Math.floor(v / 100)]} hundred${v % 100 ? ` ${spokenNumber(v % 100)}` : ''}`
  return `${spokenNumber(Math.floor(v / 1000))} thousand${v % 1000 ? ` ${spokenNumber(v % 1000)}` : ''}`
}

const plural = (n: number, word: string): string => `${spokenNumber(n)} ${word}${n === 1 ? '' : 's'}`

/** Seconds after the minute, the way a runner says a time: 52 -> "fifty-two", 8 -> "oh eight". */
function spokenSecondsPart(s: number): string {
  return s < 10 ? `oh ${ONES[s]}` : spokenNumber(s)
}

/**
 * A time as words: 412 s -> "six fifty-two", 1628 -> "twenty-seven oh eight", 1800 -> "thirty minutes", 45 -> "forty-five seconds",
 * 3725 -> "one hour two minutes". Whole minutes say the unit so "thirty" is never ambiguous.
 */
export function spokenClock(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  if (total < 60) return plural(total, 'second')
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${plural(h, 'hour')}${m ? ` ${plural(m, 'minute')}` : ''}`
  return s === 0 ? plural(m, 'minute') : `${spokenNumber(m)} ${spokenSecondsPart(s)}`
}

/** A length of time to announce a segment: 240 -> "four minutes", 90 -> "one minute thirty seconds", 45 -> "forty-five seconds". */
export function spokenDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  if (total < 60) return plural(total, 'second')
  const m = Math.floor(total / 60)
  const s = total % 60
  return s === 0 ? plural(m, 'minute') : `${plural(m, 'minute')} ${plural(s, 'second')}`
}

/** A pace per km (always passed as seconds per km) in the runner's unit: 412 -> "six fifty-two", 420 -> "seven", 389 -> "six twenty-nine". */
export function spokenPace(secPerKm: number, units: Units): string {
  if (!(secPerKm > 0) || !Number.isFinite(secPerKm)) return 'unknown'
  const sec = Math.round(units === 'mi' ? secPerKm * (METRES_PER_MILE / 1000) : secPerKm)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s === 0 ? spokenNumber(m) : `${spokenNumber(m)} ${spokenSecondsPart(s)}`
}

function digits(s: string): string {
  return s
    .split('')
    .map((c) => ONES[Number(c)])
    .join(' ')
}

/**
 * A distance in the runner's unit: 5000 m -> "five kilometres", 1000 -> "one kilometre", 780 -> "point seven eight kilometres",
 * 5250 -> "five point two five kilometres". Rounded to two decimals; 3 miles -> "three miles".
 */
export function spokenDistance(m: number, units: Units): string {
  const unit = units === 'mi' ? 'mile' : 'kilometre'
  const v = Math.round(((Number.isFinite(m) ? Math.max(0, m) : 0) / (units === 'mi' ? METRES_PER_MILE : 1000)) * 100) / 100
  const whole = Math.floor(v)
  const frac = Math.round((v - whole) * 100)
  if (frac === 0) return `${spokenNumber(whole)} ${unit}${whole === 1 ? '' : 's'}`
  const fracText = frac % 10 === 0 ? String(frac / 10) : String(frac).padStart(2, '0')
  const point = `point ${digits(fracText)}`
  return `${whole === 0 ? point : `${spokenNumber(whole)} ${point}`} ${unit}s`
}

/** Short lap lengths in metres, to 10 m: 400 -> "four hundred metres", 1250 -> "one thousand two hundred fifty metres". */
export function spokenMetres(m: number): string {
  const rounded = Math.round((Number.isFinite(m) ? Math.max(0, m) : 0) / 10) * 10
  return plural(rounded, 'metre')
}
