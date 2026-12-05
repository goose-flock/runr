// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { darkPalette, lightPalette } from '@goose/tokens'
import { applyContrast, contrastOn, INK3_DARK, INK3_LIGHT } from './contrast'

describe('small label ink', () => {
  it('is at least 4.5:1 on every ground it sits on', () => {
    expect(contrastOn(INK3_DARK, darkPalette.ground)).toBeGreaterThanOrEqual(4.5)
    expect(contrastOn(INK3_DARK, darkPalette.raise)).toBeGreaterThanOrEqual(4.5)
    expect(contrastOn(INK3_DARK, darkPalette.sheet)).toBeGreaterThanOrEqual(4.5)
    expect(contrastOn(INK3_LIGHT, lightPalette.ground)).toBeGreaterThanOrEqual(4.5)
    expect(contrastOn(INK3_LIGHT, lightPalette.raise)).toBeGreaterThanOrEqual(4.5)
    expect(contrastOn(INK3_LIGHT, lightPalette.sheet)).toBeGreaterThanOrEqual(4.5)
  })
  it('the kit value was below it, and applyContrast replaces it', () => {
    expect(contrastOn('rgba(255,255,255,0.40)', '#000000')).toBeLessThan(4.5)
    applyContrast()
    expect(darkPalette.ink3).toBe(INK3_DARK)
    expect(lightPalette.ink3).toBe(INK3_LIGHT)
  })
})
