// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// /app-icon: the three launcher icon sets, one tap switches (@goose/app-icons).
import { View } from 'react-native'
import { router } from 'expo-router'
import { AppIconPicker, type AppIconSet } from '@goose/app-icons'
import { Label, Screen } from '@goose/ui-native'
import { BackLink, WordHeadline } from '../ready/parts'
import { ICON_NOTE, ICON_SETS } from './iconSets'

const PREVIEWS = {
  clay: require('../../../assets/icons/clay/preview.png'),
  cutout: require('../../../assets/icons/cutout/preview.png'),
  monogram: require('../../../assets/icons/monogram/preview.png'),
} as const

const SETS: AppIconSet[] = ICON_SETS.map((s) => ({ ...s, preview: PREVIEWS[s.id] }))

export function AppIconScreen() {
  return (
    <Screen mode="theme" scroll>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingTop: 8 }}>
        <BackLink label="You" to="You" onPress={() => router.back()} />
        <Label tone="ink3">Appearance</Label>
      </View>
      <View style={{ marginTop: 4 }}>
        <WordHeadline text="App icon" size={48} />
      </View>
      <AppIconPicker sets={SETS} note={ICON_NOTE} style={{ marginTop: 24 }} />
    </Screen>
  )
}
