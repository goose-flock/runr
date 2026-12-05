// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { DEFAULT_LOOK, LOOK_KEY, parseLook, schemeForLook } from './look'

describe('Look', () => {
  it('uses the flock.look key and is Black by default', () => {
    expect(LOOK_KEY).toBe('flock.look')
    expect(DEFAULT_LOOK).toBe('black')
  })
  it('an install that never chose, or a bad value, gets Black', () => {
    expect(parseLook(undefined)).toBe('black')
    expect(parseLook(null)).toBe('black')
    expect(parseLook('neon')).toBe('black')
  })
  it('keeps the three values', () => {
    expect(parseLook('black')).toBe('black')
    expect(parseLook('paper')).toBe('paper')
    expect(parseLook('phone')).toBe('phone')
  })
  it('pins dark for Black, light for Paper, nothing for Like phone', () => {
    expect(schemeForLook('black')).toBe('dark')
    expect(schemeForLook('paper')).toBe('light')
    expect(schemeForLook('phone')).toBeNull()
  })
})
