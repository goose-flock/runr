// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { TextInput, View } from 'react-native'
import { Body, Label, useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'

/** A labelled text field in the kit's look with an inline message under it. */
export function Field({ label, value, onChange, placeholder, error, keyboard = 'default', flex = 1 }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; error?: string; keyboard?: 'default' | 'decimal-pad' | 'numbers-and-punctuation'; flex?: number }) {
  const { palette } = useTheme()
  return (
    <View style={{ flex, gap: 6 }}>
      <Label tone={error ? 'warn' : 'ink3'}>{label}</Label>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={palette.ink3}
        keyboardType={keyboard}
        accessibilityLabel={label}
        autoCorrect={false}
        style={{ height: 48, borderWidth: 1, borderColor: error ? palette.warn : palette.hair, paddingHorizontal: 12, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17 }}
      />
      {error ? (
        <Body size="secondary" tone="warn" accessibilityLiveRegion="polite">
          {error}
        </Body>
      ) : null}
    </View>
  )
}
