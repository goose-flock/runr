// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { fmtClock, fmtDay, fmtDistance, fmtDuration, fmtPace, fmtTimeOfDay, NO_PACE, paceUnitLabel, toUnits, unitsLabel } from './format'

describe('formatters', () => {
  it('pace per km and per mile, and the empty form for no pace', () => {
    expect(fmtPace(402, 'km')).toBe('6:42')
    expect(fmtPace(400, 'mi')).toBe('10:44')
    expect(fmtPace(null, 'km')).toBe(NO_PACE)
    expect(fmtPace(0, 'km')).toBe(NO_PACE)
    expect(fmtPace(Number.NaN, 'km')).toBe(NO_PACE)
    expect(fmtPace(7000, 'km')).toBe(NO_PACE)
    expect(NO_PACE).toBe('–:––')
  })
  it('distance: two decimals under 100, one above, zero for bad input, miles', () => {
    expect(fmtDistance(5020, 'km')).toBe('5.02')
    expect(fmtDistance(15800, 'km')).toBe('15.80')
    expect(fmtDistance(120_000, 'km')).toBe('120.0')
    expect(fmtDistance(0, 'km')).toBe('0.00')
    expect(fmtDistance(null, 'km')).toBe('0.00')
    expect(fmtDistance(1609.344, 'mi')).toBe('1.00')
    expect(toUnits(2000, 'km')).toBe(2)
  })
  it('the ticking clock rounds down and drops the hour when there is none', () => {
    expect(fmtClock(0)).toBe('0:00')
    expect(fmtClock(29_999)).toBe('0:29')
    expect(fmtClock((29 * 60 + 21) * 1000)).toBe('29:21')
    expect(fmtClock(((1 * 60 + 50) * 60 + 9) * 1000)).toBe('1:50:09')
    expect(fmtClock(null)).toBe('0:00')
    expect(fmtClock(-5)).toBe('0:00')
  })
  it('durations in words', () => {
    expect(fmtDuration(45_000)).toBe('45 s')
    expect(fmtDuration(31 * 60_000)).toBe('31 min')
    expect(fmtDuration(108 * 60_000)).toBe('1 h 48 min')
    expect(fmtDuration(2 * 3_600_000)).toBe('2 h')
  })
  it('day labels in the device zone', () => {
    const t = Date.UTC(2026, 10, 22, 23, 30, 0) // Sun 22 Nov 23:30 UTC
    expect(fmtDay(t, 0)).toBe('SUN 22 NOV')
    expect(fmtDay(t, 60)).toBe('MON 23 NOV')
    expect(fmtTimeOfDay(Date.UTC(2026, 10, 22, 11, 42, 0), 0)).toBe('11:42 AM')
    expect(fmtTimeOfDay(Date.UTC(2026, 10, 22, 0, 5, 0), 0)).toBe('12:05 AM')
  })
  it('unit labels', () => {
    expect(unitsLabel('km')).toBe('KM')
    expect(unitsLabel('mi')).toBe('MI')
    expect(paceUnitLabel('mi')).toBe('/MI')
  })
})
