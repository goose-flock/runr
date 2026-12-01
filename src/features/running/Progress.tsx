// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** A hairline progress bar with `0` on the left and a label on the right. */
import { View } from 'react-native'
import { Label, useTheme, useTone, type Tone } from '@goose/ui-native'
import type { RunningView } from './view'

/** A 2 px hairline with a fill in Air (or ink 2) and `0` on the left, `0.62 KM TO GO` on the right. */
export function Progress({ p }: { p: NonNullable<RunningView['progress']> }) {
  const { palette } = useTheme()
  const tone = useTone()
  return (
    <View>
      <View style={{ height: 2, backgroundColor: palette.hair2 }}>
        <View style={{ height: 2, width: `${Math.round(p.fraction * 1000) / 10}%`, backgroundColor: tone(p.tone as Tone) }} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
        <Label tone="ink3">{p.left}</Label>
        {p.right ? <Label tone={p.rightTone as Tone}>{p.right}</Label> : <View />}
      </View>
    </View>
  )
}
