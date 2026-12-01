// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pieces of the Running screen: the rep eggs and the hold-to-act pill. The progress bar is Progress.tsx. */
import { Pressable, View } from 'react-native'
import { Body, Egg, useTheme } from '@goose/ui-native'

/** One egg per rep under the bar: done filled, current ringed, later hollow. */
export function RepEggs({ eggs }: { eggs: Array<'done' | 'now' | 'planned'> }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 20 }} accessible accessibilityLabel={`${eggs.filter((e) => e === 'done').length} of ${eggs.length} reps done`}>
      {eggs.map((e, i) => (
        <Egg key={i} state={e} size={28} label={null} />
      ))}
    </View>
  )
}

/** A pill that acts only after a hold (the location-off state's "Hold to pause", so a pocket cannot pause it). A tap does nothing; a screen reader activates at once. */
export function HoldPill({ label, onFire, holdMs = 600 }: { label: string; onFire: () => void; holdMs?: number }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={`Hold for ${holdMs / 1000} seconds`}
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={onFire}
      delayLongPress={holdMs}
      onLongPress={onFire}
      style={({ pressed }) => ({ height: 56, paddingHorizontal: 20, borderRadius: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: palette.hair, backgroundColor: pressed ? palette.hair2 : 'transparent' })}
    >
      <Body size="secondary" strong>
        {label}
      </Body>
    </Pressable>
  )
}
