// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure parts of Shoes: status words, the line toward retirement, the edit form. */
import type { RetirementStatus, ShoeInput, ShoeUsage } from '../../data/repo/shoe'
import { METRES_PER_MILE, type Units } from '../../lib/format'

export type StatusWord = 'ACTIVE' | 'SOON' | 'RETIRE' | 'RETIRED'

const WORDS: Record<RetirementStatus, StatusWord> = { active: 'ACTIVE', approaching: 'SOON', 'retire-now': 'RETIRE', retired: 'RETIRED' }

export const statusWord = (s: RetirementStatus): StatusWord => WORDS[s]

/** How far along toward the retirement distance, 0..1; null when the pair has no retirement distance. */
export function retireFraction(s: Pick<ShoeUsage, 'distanceM' | 'retireAfterM'>): number | null {
  if (!s.retireAfterM || s.retireAfterM <= 0) return null
  return Math.max(0, Math.min(1, s.distanceM / s.retireAfterM))
}

const unitM = (u: Units) => (u === 'mi' ? METRES_PER_MILE : 1000)

/** Whole units on the pair, as the 28 px figure shows them. */
export function shoeFigure(distanceM: number, units: Units): string {
  return String(Math.round(distanceM / unitM(units)))
}

/** A number typed in the runner's unit to metres; null when it is not a number or negative. Empty is not a number (callers decide). */
export function parseUnitM(text: string, units: Units): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^(\d+(\.\d+)?|\.\d+)$/.test(t)) return null
  return Math.round(Number(t) * unitM(units))
}

/** Metres as the text of a field ("412", "412.5"); empty for undefined or 0 when `emptyZero`. */
export function unitText(m: number | undefined, units: Units, emptyZero = false): string {
  if (m === undefined || (emptyZero && m === 0)) return ''
  const v = Math.round((m / unitM(units)) * 10) / 10
  return String(v)
}

export interface ShoeForm {
  name: string
  nickname: string
  retireAfter: string
  alreadyOn: string
  isDefault: boolean
}

export type ShoeFormResult = { ok: true; value: ShoeInput } | { ok: false; errors: Partial<Record<'name' | 'retireAfter' | 'alreadyOn', string>> }

/** The form to what `shoes.save` takes. Name is required; "retire after" must be over 0 when given; "already on them" 0 or more. */
export function parseShoeForm(f: ShoeForm, units: Units): ShoeFormResult {
  const errors: Partial<Record<'name' | 'retireAfter' | 'alreadyOn', string>> = {}
  const name = f.name.trim()
  if (!name) errors.name = 'Give the pair a name.'
  let retireAfterM: number | undefined
  if (f.retireAfter.trim()) {
    const m = parseUnitM(f.retireAfter, units)
    if (m === null || m <= 0) errors.retireAfter = 'Enter a distance over 0, or leave it empty.'
    else retireAfterM = m
  }
  let startDistanceM = 0
  if (f.alreadyOn.trim()) {
    const m = parseUnitM(f.alreadyOn, units)
    if (m === null) errors.alreadyOn = 'Enter a distance, or leave it empty.'
    else startDistanceM = m
  }
  if (Object.keys(errors).length) return { ok: false, errors }
  return {
    ok: true,
    value: { name, nickname: f.nickname.trim() || undefined, retireAfterM, startDistanceM, isDefault: f.isDefault },
  }
}
