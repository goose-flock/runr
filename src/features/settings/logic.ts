// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure parts of You and Voice: option lists, the weight field, the delete phrase, the voice screen's words. */
import type { RunPlan } from '@goose/flock-events'
import type { Db } from '../../data/db'
import type { Settings } from '../../data/repo/settings'
import type { Units } from '../../lib/format'

export const UNIT_OPTIONS = [
  { value: 'km', label: 'KM' },
  { value: 'mi', label: 'MI' },
] as const

export const ON_OFF = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
] as const

export const PRIVACY_OPTIONS = [
  { value: '200', label: '200 M' },
  { value: '0', label: 'Off' },
] as const

/** Speak (Voice): every km, every 5 min, only alerts, off. */
export const CUE_OPTIONS = [
  { value: 'km', label: 'Every km' },
  { value: 'time5', label: 'Every 5 min' },
  { value: 'alerts', label: 'Only alerts' },
  { value: 'off', label: 'Off' },
] as const

export const cueModeLabel = (m: Settings['cueMode']): string => CUE_OPTIONS.find((o) => o.value === m)?.label ?? 'Every km'

export const onOff = (v: boolean): 'on' | 'off' => (v ? 'on' : 'off')

export const DEFAULT_WEIGHT_KG = 70

export type WeightResult = { ok: true; kg: number | null } | { ok: false; error: string }

/** The weight field: empty means "use the 70 kg default" (null); otherwise 30 to 250 kg. A comma is a decimal point. */
export function parseWeight(text: string): WeightResult {
  const t = text.trim().replace(',', '.')
  if (!t) return { ok: true, kg: null }
  if (!/^\d+(\.\d+)?$/.test(t)) return { ok: false, error: 'Enter your weight in kg, or leave it empty.' }
  const kg = Math.round(Number(t) * 10) / 10
  return kg >= 30 && kg <= 250 ? { ok: true, kg } : { ok: false, error: 'Use a weight between 30 and 250 kg.' }
}

export const weightHint = (kg: number | null): string => (kg === null ? `Empty: ${DEFAULT_WEIGHT_KG} kg is used, and runs say so.` : 'Used for the calorie estimate.')

export const DELETE_PHRASE = 'DELETE'
export const confirmMatches = (typed: string): boolean => typed.trim() === DELETE_PHRASE

/** Delete all runs: every run row, soft-deleted ones included. Shoes and settings stay; their distance falls back to what was already on them. */
export async function deleteAllRuns(db: Db): Promise<void> {
  await db.run('DELETE FROM run')
}

export const LICENCES: ReadonlyArray<{ name: string; licence: string }> = [
  { name: 'Archivo (type)', licence: 'SIL Open Font Licence 1.1' },
  { name: 'React Native, React, Expo', licence: 'MIT' },
  { name: 'react-native-svg, reanimated, gesture handler', licence: 'MIT' },
  { name: 'Runr', licence: 'GNU Affero General Public License 3.0 only' },
  { name: 'The Goose Flock packages', licence: 'Apache License 2.0' },
]

// ── What Runr says ────────────────────────────────────────────────────────────

/** The run the script is written for: today's Repr plan when there is one, else an easy 5 km (3 mi). */
export function sampleVoicePlan(units: Units): RunPlan {
  return { kind: 'easy', distanceM: units === 'mi' ? 4828 : 5000 }
}

/** "An easy 5 km, written out. Every kilometre: distance, time, average pace. It keeps talking with the screen off." */
export function voiceIntro(planWords: string, units: Units, mode: Settings['cueMode']): string {
  const unit = units === 'mi' ? 'mile' : 'kilometre'
  const what = `${planWords}, written out.`
  switch (mode) {
    case 'km':
      return `${what} Every ${unit}: distance, time, average pace. It keeps talking with the screen off.`
    case 'time5':
      return `${what} Every five minutes: time, distance, pace. It keeps talking with the screen off.`
    case 'alerts':
      return `${what} Only the moments that matter. It keeps talking with the screen off.`
    default:
      return `${what} Voice is off, so Runr stays quiet. Pick how often it speaks below.`
  }
}

/** The sentence a plan is spoken about: "An easy 5 km" for the sample, else the plan's title. */
export function sampleWords(title: string, kind: RunPlan['kind'] | undefined, own: boolean): string {
  if (!own && kind === 'easy') return `An easy ${title.replace(/^Easy\s+/i, '')}`
  return title
}
