// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Body, Label, useTheme, type Tone } from '@goose/ui-native'

/**
 * One fact of a run: label left, value right, a hairline above. Pass `children` for a control instead of a value
 * (the feel cells, the notes field). `onPress` makes the row a button.
 */
export function FactRow({
  label,
  value,
  tone = 'ink',
  onPress,
  hint,
  children,
  right,
}: {
  label: string
  value?: string
  tone?: Tone
  onPress?: () => void
  hint?: string
  children?: ReactNode
  /** Something after the value on the right (a pill). */
  right?: ReactNode
}) {
  const { palette } = useTheme()
  const top = { borderTopWidth: 1, borderTopColor: palette.hair2 } as const
  if (children) {
    return (
      <View style={[top, { paddingVertical: 14, gap: 10 }]}>
        <Label tone="ink3">{label}</Label>
        {children}
      </View>
    )
  }
  const inner = (
    <>
      <Label tone="ink3" style={{ width: 96 }}>
        {label}
      </Label>
      <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        {value !== undefined ? (
          <Body tone={tone} style={{ textAlign: 'right', flexShrink: 1 }}>
            {value}
          </Body>
        ) : null}
        {right}
      </View>
    </>
  )
  const style = { minHeight: 56, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 } as const
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value ?? ''}`} accessibilityHint={hint} onPress={onPress} style={({ pressed }) => [top, style, pressed && { backgroundColor: palette.hair2 }]}>
      {inner}
    </Pressable>
  ) : (
    <View style={[top, style]}>{inner}</View>
  )
}
