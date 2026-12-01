// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { View } from 'react-native'
import { Egg, Figure, Label, useTheme } from '@goose/ui-native'
import { eggFigure, eggHeight, type WeekEggDay } from './model'

/** Seven columns Monday first, an egg per day sized by its km with the km as a 28 px figure above it. */
export interface WeekEggsProps {
  days: WeekEggDay[]
  /** Height of the tallest egg column (the figure above it included), default 64 + the figure. */
  height?: number
  /** The unit `days[].km` is in; the egg sizes are defined in km. Default 'km'. */
  units?: 'km' | 'mi'
  /** A week with nothing done or planned draws only the axis and the day letters, not a tall empty chart. */
  collapseEmpty?: boolean
}

const FIGURE_H = 32
const MI = 1.609344

export function WeekEggs({ days, height = 64 + FIGURE_H + 8, units = 'km', collapseEmpty = false }: WeekEggsProps) {
  const { palette, accentText } = useTheme()
  const toKm = (v: number | null) => (v === null ? null : units === 'mi' ? v * MI : v)
  const blank = collapseEmpty && days.every((d) => d.state === 'rest')
  const maxKm = Math.max(0, ...days.map((d) => toKm(d.km) ?? 0))
  const eggMax = Math.min(64, Math.max(20, height - FIGURE_H - 8))
  const scale = eggMax / 64
  const labelText = (d: WeekEggDay) => `${d.label}${d.today ? ', today' : ''}`
  const spoken = days
    .map((d) => {
      const fig = eggFigure(d)
      return `${labelText(d)}: ${d.state === 'rest' ? 'rest' : `${d.state === 'done' ? 'ran' : 'planned'} ${fig ?? 'a run'}`}`
    })
    .join('. ')

  return (
    <View accessible accessibilityLabel={`This week. ${spoken}`} style={{ borderBottomWidth: 1, borderBottomColor: palette.hair, paddingBottom: 6 }}>
      <View style={{ flexDirection: 'row' }}>
        {days.map((d, i) => {
          const fig = eggFigure(d)
          const h = Math.round(eggHeight(toKm(d.km), maxKm) * scale)
          return (
            <View key={i} style={{ flex: 1, alignItems: 'center' }}>
              <View style={{ height: blank ? 4 : height, justifyContent: 'flex-end', alignItems: 'center' }}>
                {fig !== null ? (
                  <View style={{ height: FIGURE_H, justifyContent: 'flex-end' }}>
                    <Figure value={fig} size="list" weight="regular" color={d.state === 'done' ? palette.ink : palette.ink2} />
                  </View>
                ) : null}
                {d.state === 'rest' ? (
                  <View style={{ height: 4 }} />
                ) : (
                  <View style={{ marginTop: 4 }}>
                    <Egg state={d.state === 'done' ? 'done' : d.state === 'now' ? 'now' : 'planned'} size={h} color={d.state === 'done' ? accentText : undefined} label={null} />
                  </View>
                )}
              </View>
              <Label tone={d.today ? 'accent' : 'ink3'} style={{ marginTop: 8 }}>
                {d.label}
              </Label>
            </View>
          )
        })}
      </View>
    </View>
  )
}
