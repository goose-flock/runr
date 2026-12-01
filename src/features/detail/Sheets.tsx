// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { Body, Label, Sheet, useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'
import type { ShoeUsage } from '../../data/repo/shoe'
import { SheetBody } from '../target/SheetSlab'
import { fmtDistance, type Units } from '../../lib/format'

/** A row of a sheet menu: 56 px, the label at 17, hairline above. */
export function MenuRow({ label, sub, onPress, tone = 'ink', selected }: { label: string; sub?: string; onPress: () => void; tone?: 'ink' | 'warn'; selected?: boolean }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 56, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.hair2, backgroundColor: pressed ? palette.hair2 : 'transparent', paddingVertical: 8 })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ fontFamily: selected ? fontFamily.wordSemiBold : fontFamily.wordMedium, fontSize: 17, color: tone === 'warn' ? palette.warn : palette.ink, includeFontPadding: false }}>{label}</Text>
        {sub ? (
          <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink2, includeFontPadding: false }}>{sub}</Text>
        ) : null}
      </View>
    </Pressable>
  )
}

/** The `⋯` menu of Run detail: Export GPX, Trim end, Delete. */
export function MenuSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Label tone="ink">This run</Label>
      <View style={{ marginTop: 12 }}>{children}</View>
    </Sheet>
  )
}

/** Tap the name to rename: one field, one slab. */
export function RenameSheet({ visible, name, onClose, onSave }: { visible: boolean; name: string; onClose: () => void; onSave: (name: string) => void }) {
  const { palette } = useTheme()
  const [text, setText] = useState(name)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (visible) setText(name)
  }, [visible, name])
  return (
    <Sheet visible={visible} onClose={onClose} scroll={false}>
      <SheetBody slab={{ label: 'Names this run', figure: { value: 'Save name' }, onPress: () => onSave(text.trim()) }}>
        <Label tone="ink">Name</Label>
        <TextInput
          value={text}
          onChangeText={setText}
          autoFocus
          selectTextOnFocus
          maxLength={60}
          placeholder="Morning run"
          placeholderTextColor={palette.ink3}
          accessibilityLabel="Run name"
          style={{ marginTop: 12, height: 56, borderWidth: 1, borderColor: palette.hair, paddingHorizontal: 14, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 20 }}
        />
        <Body size="secondary" tone="ink3" style={{ marginTop: 8 }}>
          Leave it empty for the time-of-day name.
        </Body>
      </SheetBody>
    </Sheet>
  )
}

/** The shoe of a run: active pairs and "No shoe". */
export function ShoeSheet({ visible, shoes, current, units, onClose, onPick }: { visible: boolean; shoes: ShoeUsage[]; current: string | null; units: Units; onClose: () => void; onPick: (id: string | null) => void }) {
  const active = shoes.filter((s) => s.retiredAt === undefined)
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Label tone="ink">Shoe</Label>
      <View style={{ marginTop: 12 }}>
        {active.map((s) => (
          <MenuRow key={s.id} label={s.name} sub={`${fmtDistance(s.distanceM, units)} ${units}`} selected={s.id === current} onPress={() => onPick(s.id)} />
        ))}
        <MenuRow label="No shoe" selected={current === null} onPress={() => onPick(null)} />
      </View>
      {active.length === 0 ? (
        <Body size="secondary" tone="ink2" style={{ marginTop: 12 }}>
          No shoes yet. Add a pair under You, Shoes.
        </Body>
      ) : null}
    </Sheet>
  )
}
