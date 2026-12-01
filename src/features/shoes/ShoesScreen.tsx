// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { Body, Egg, Figure, Label, Pill, Screen, Slab, useTheme } from '@goose/ui-native'
import { useRepos } from '../../app/_db'
import type { ShoeUsage } from '../../data/repo/shoe'
import { unitsLabel, type Units } from '../../lib/format'
import { retireFraction, shoeFigure, statusWord } from './logic'
import { WordHeadline, BackLink } from '../ready/parts'

/** Shoes: a row per pair with its distance, a hair line toward retirement and a status word. The default pair has an Air egg. */
export function ShoesScreen() {
  const repos = useRepos()
  const { palette, accentText } = useTheme()
  const [shoes, setShoes] = useState<ShoeUsage[] | null>(null)
  const [units, setUnits] = useState<Units>('km')
  const [error, setError] = useState(false)

  const load = useCallback(async () => {
    try {
      const [list, s] = await Promise.all([repos.shoes.list(), repos.settings.all()])
      setShoes(list)
      setUnits(s.units)
      setError(false)
    } catch {
      setError(true)
    }
  }, [repos])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const add = () => router.push({ pathname: '/shoes/[id]', params: { id: 'new' } })
  const empty = shoes !== null && shoes.length === 0

  return (
    <Screen mode="theme" scroll footer={empty ? <Slab label="Adds a pair" figure={{ value: 'Add shoes' }} onPress={add} /> : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingTop: 8 }}>
        <BackLink label="You" to="You" onPress={() => router.back()} />
        {shoes && shoes.length > 0 ? <Pill label="+ Add" height={44} onPress={add} accessibilityLabel="Add shoes" /> : <Label tone="ink3">Shoes</Label>}
      </View>
      <View style={{ marginTop: 4 }}>
        <WordHeadline text="Shoes" />
      </View>

      {error ? (
        <View style={{ marginTop: 24, gap: 12, alignItems: 'flex-start' }}>
          <Body>Your shoes couldn&apos;t be read.</Body>
          <Pill label="Try again" height={44} onPress={() => void load()} />
        </View>
      ) : null}
      {empty ? (
        <Body tone="ink2" style={{ marginTop: 16 }}>
          Add your running shoes to see how far each pair has gone. Runr counts every run you give them.
        </Body>
      ) : null}

      <View style={{ marginTop: 24 }}>
        {(shoes ?? []).map((s) => {
          const frac = retireFraction(s)
          const word = statusWord(s.status)
          return (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              accessibilityLabel={`${s.name}, ${shoeFigure(s.distanceM, units)} ${units}, ${word.toLowerCase()}${s.isDefault ? ', default pair' : ''}`}
              onPress={() => router.push({ pathname: '/shoes/[id]', params: { id: s.id } })}
              style={({ pressed }) => ({ paddingVertical: 16, borderTopWidth: 1, borderTopColor: palette.hair, backgroundColor: pressed ? palette.hair2 : 'transparent', opacity: s.retiredAt !== undefined ? 0.6 : 1 })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {s.isDefault ? <Egg state="done" color={accentText} size={18} label="Default pair" /> : null}
                  <View style={{ flex: 1 }}>
                    <Body strong numberOfLines={1}>
                      {s.name}
                    </Body>
                    {s.nickname ? (
                      <Body size="secondary" tone="ink2" numberOfLines={1}>
                        {s.nickname}
                      </Body>
                    ) : null}
                  </View>
                </View>
                <Figure value={shoeFigure(s.distanceM, units)} unit={unitsLabel(units)} size="list" />
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
                <View style={{ flex: 1, height: 2, backgroundColor: palette.hair }}>
                  {frac !== null ? <View style={{ width: `${Math.round(frac * 100)}%`, height: 2, backgroundColor: s.status === 'retire-now' ? palette.warn : accentText }} /> : null}
                </View>
                <Label tone={s.status === 'retire-now' ? 'warn' : 'ink3'}>{word}</Label>
              </View>
            </Pressable>
          )
        })}
      </View>
    </Screen>
  )
}
