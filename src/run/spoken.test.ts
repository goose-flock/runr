// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { spokenClock, spokenDistance, spokenDuration, spokenMetres, spokenNumber, spokenPace } from './spoken'

describe('spokenNumber', () => {
  it('spells out whole numbers', () => {
    expect(spokenNumber(0)).toBe('zero')
    expect(spokenNumber(13)).toBe('thirteen')
    expect(spokenNumber(21)).toBe('twenty-one')
    expect(spokenNumber(100)).toBe('one hundred')
    expect(spokenNumber(205)).toBe('two hundred five')
    expect(spokenNumber(1250)).toBe('one thousand two hundred fifty')
  })
  it('clamps and rounds bad input', () => {
    expect(spokenNumber(-4)).toBe('zero')
    expect(spokenNumber(Number.NaN)).toBe('zero')
    expect(spokenNumber(2.6)).toBe('three')
  })
})

describe('spokenClock (a time the way a runner says it)', () => {
  it('says minutes then seconds', () => {
    expect(spokenClock(412)).toBe('six fifty-two')
    expect(spokenClock(818)).toBe('thirteen thirty-eight')
    expect(spokenClock(1628)).toBe('twenty-seven oh eight')
    expect(spokenClock(2030)).toBe('thirty-three fifty')
  })
  it('names the unit for whole minutes, under a minute and over an hour', () => {
    expect(spokenClock(1800)).toBe('thirty minutes')
    expect(spokenClock(60)).toBe('one minute')
    expect(spokenClock(45)).toBe('forty-five seconds')
    expect(spokenClock(3725)).toBe('one hour two minutes')
    expect(spokenClock(7200)).toBe('two hours')
  })
})

describe('spokenDuration', () => {
  it('reads segment lengths', () => {
    expect(spokenDuration(240)).toBe('four minutes')
    expect(spokenDuration(120)).toBe('two minutes')
    expect(spokenDuration(90)).toBe('one minute thirty seconds')
    expect(spokenDuration(30)).toBe('thirty seconds')
    expect(spokenDuration(1800)).toBe('thirty minutes')
  })
})

describe('spokenPace', () => {
  it('reads a pace per km and per mile', () => {
    expect(spokenPace(412, 'km')).toBe('six fifty-two')
    expect(spokenPace(407, 'km')).toBe('six forty-seven')
    expect(spokenPace(420, 'km')).toBe('seven')
    expect(spokenPace(389, 'km')).toBe('six twenty-nine')
    expect(spokenPace(300, 'mi')).toBe('eight oh three') // 300 s/km = 8:03 /mi
  })
  it('says unknown for no pace', () => {
    expect(spokenPace(0, 'km')).toBe('unknown')
    expect(spokenPace(Number.NaN, 'km')).toBe('unknown')
  })
})

describe('spokenDistance', () => {
  it('whole units, singular and plural', () => {
    expect(spokenDistance(5000, 'km')).toBe('five kilometres')
    expect(spokenDistance(1000, 'km')).toBe('one kilometre')
    expect(spokenDistance(3 * 1609.344, 'mi')).toBe('three miles')
    expect(spokenDistance(1609.344, 'mi')).toBe('one mile')
  })
  it('decimals digit by digit, to two places', () => {
    expect(spokenDistance(780, 'km')).toBe('point seven eight kilometres')
    expect(spokenDistance(5250, 'km')).toBe('five point two five kilometres')
    expect(spokenDistance(5200, 'km')).toBe('five point two kilometres')
    expect(spokenDistance(1050, 'km')).toBe('one point zero five kilometres')
  })
  it('short lap lengths in metres', () => {
    expect(spokenMetres(400)).toBe('four hundred metres')
    expect(spokenMetres(404)).toBe('four hundred metres')
    expect(spokenMetres(10)).toBe('ten metres')
  })
})
