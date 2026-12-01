// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { HEADLINE_LINE_EM, HEADLINE_PX, headlineSteps } from './headline'

describe('word headline metrics', () => {
  it('is 56 px, not the numerals 104', () => {
    expect(HEADLINE_PX).toBe(56)
    expect(headlineSteps(56)).toEqual([56, 48, 40])
    expect(headlineSteps(48)).toEqual([48, 41, 34])
  })
  it('has a line tall enough for descenders (the numerals 0.95 em line cut g, p and y flat)', () => {
    expect(HEADLINE_LINE_EM).toBeGreaterThanOrEqual(1.1)
  })
})
