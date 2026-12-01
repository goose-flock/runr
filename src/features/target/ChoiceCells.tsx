// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, Text, View } from 'react-native'
import { useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'

/** The target sheet's choice cells and chips: labels centred, unselected chips in ink 2. Same square cells and inverted
 *  selection as @goose/ui-native Cells and Chips, which left-align and use full ink (a package change would need a new release for every app). */
export interface ChoiceOption<T extends string> {
  value: T
  label: string
  /** Drawn in the warning colour (the check-in's Pain); selected, it is the warning colour as a fill. */
  pain?: boolean
}

interface Props<T extends string> {
  options: readonly ChoiceOption<T>[]
  value: T | null | undefined
  onChange: (value: T) => void
  accessibilityLabel?: string
}

export function CentredCells<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  height = 48,
  columns,
}: Props<T> & { height?: number; columns?: number }) {
  const { palette } = useTheme()
  // one row by default (the target sheet); `columns` wraps into a grid (the check-in is 2 x 2)
  const wrap = columns !== undefined
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={{ flexDirection: 'row', flexWrap: wrap ? 'wrap' : 'nowrap', borderTopWidth: 1, borderLeftWidth: 1, borderColor: palette.hair }}>
      {options.map((o) => {
        const on = o.value === value
        const bg = on ? (o.pain ? palette.warn : palette.invBg) : 'transparent'
        const fg = on ? (o.pain ? '#ffffff' : palette.invFg) : o.pain ? palette.warn : palette.ink
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{ ...(wrap ? { width: `${100 / columns}%` as const } : { flex: 1 }), height, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, borderRightWidth: 1, borderBottomWidth: 1, borderColor: palette.hair, backgroundColor: bg }}
          >
            <Text numberOfLines={1} style={{ fontFamily: fontFamily.wordMedium, fontSize: 17, color: fg, includeFontPadding: false, textAlign: 'center' }}>
              {o.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export function CentredChips<T extends string>({ options, value, onChange, accessibilityLabel }: Props<T>) {
  const { palette } = useTheme()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{ height: 48, minWidth: 48, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: on ? palette.invBg : palette.hair, backgroundColor: on ? palette.invBg : 'transparent' }}
          >
            <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 17, color: on ? palette.invFg : palette.ink2, includeFontPadding: false, textAlign: 'center' }}>{o.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}
