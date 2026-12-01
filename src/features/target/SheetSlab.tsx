// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { ReactNode } from 'react'
import { ScrollView, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Slab, type SlabProps } from '@goose/ui-native'

/**
 * Body and slab for a kit `Sheet` (pass `scroll={false}` to the Sheet): the body scrolls inside 62 % of the screen, the slab sits below it edge
 * to edge, bleeding through the sheet's 20 px gutters and its bottom padding.
 */
export function SheetBody({ children, slab }: { children: ReactNode; slab?: SlabProps }) {
  const { height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const bottomPad = Math.max(insets.bottom, 16) + 8
  return (
    <View>
      <ScrollView style={{ maxHeight: height * 0.62 }} bounces={false} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {slab ? (
        <View style={{ marginHorizontal: -20, marginTop: 20, marginBottom: -bottomPad }}>
          <Slab {...slab} />
        </View>
      ) : null}
    </View>
  )
}
