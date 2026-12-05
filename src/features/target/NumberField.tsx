// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { TextInput, View } from 'react-native'
import { Label, useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'

/** A numeric field in the kit's look: hairline box, 44 px minimum, label above. */
export function NumberField({
  label,
  value,
  onChange,
  placeholder,
  unit,
  flex = 1,
  decimal = true,
  onSubmit,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  unit?: string
  flex?: number
  decimal?: boolean
  /** The keyboard's check key: the sheet starts the run from it, so Start never has to be reached behind the keyboard. */
  onSubmit?: () => void
}) {
  const { palette } = useTheme()
  return (
    <View style={{ flex, gap: 6 }}>
      <Label tone="ink3">{unit ? `${label} · ${unit}` : label}</Label>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
        placeholder={placeholder}
        returnKeyType="done"
        onSubmitEditing={onSubmit}
        placeholderTextColor={palette.ink3}
        accessibilityLabel={unit ? `${label} in ${unit}` : label}
        selectionColor={palette.ink}
        style={{ height: 48, borderWidth: 1, borderColor: palette.hair, paddingHorizontal: 12, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17 }}
      />
    </View>
  )
}
