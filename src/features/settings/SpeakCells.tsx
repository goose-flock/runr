// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, Text, View } from 'react-native'
import { useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'

export interface SpeakOption<T extends string> {
  value: T
  label: string
}

/**
 * Four short choices in one hairline row: the cells share the width by their text, one line each, centred, the chosen one inverted and the
 * others ink 2. The kit's `Cells` gives each cell a quarter of the width and wraps "Every 5 min" at 17 px; this is the same grid with room for the words.
 */
export function SpeakCells<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: readonly SpeakOption<T>[]
  value: T
  onChange: (v: T) => void
  accessibilityLabel?: string
}) {
  const { palette } = useTheme()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={{ flexDirection: 'row', height: 48, borderTopWidth: 1, borderLeftWidth: 1, borderColor: palette.hair }}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{
              flexGrow: 1,
              flexShrink: 1,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 6,
              borderRightWidth: 1,
              borderBottomWidth: 1,
              borderColor: palette.hair,
              backgroundColor: on ? palette.invBg : 'transparent',
            }}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={{ fontFamily: fontFamily.wordMedium, fontSize: 16, color: on ? palette.invFg : palette.ink2, includeFontPadding: false, textAlign: 'center' }}
            >
              {o.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
