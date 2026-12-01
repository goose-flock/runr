// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Small pieces the run screens share (home, Running, Finish, Resume): the status dot row, hairline rows, the three-figure row. Built from the kit's
 * Label, Body and Figure; nothing here is a copy of kit code.
 */
import { useState, type ReactNode } from 'react'
import { Pressable, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native'
import { Body, Figure, Label, Mark, useTheme, fitFigureSize, type Tone } from '@goose/ui-native'
import Svg, { Path } from 'react-native-svg'
import { fontFamily, gutter } from '@goose/tokens'
import { HEADLINE_LINE_EM, HEADLINE_PX, headlineSteps } from './headline'
import type { ViewTone } from '../running/view'

/** A view tone as a kit tone. */
export const toTone = (t: ViewTone): Tone => t

export type DotKind = 'live' | 'ring' | 'hollow' | 'red'

/** The dot of a status row: Air when something is live, ringed while locking, hollow when nothing is, red when wrong. */
export function Dot({ kind, size = 8 }: { kind: DotKind; size?: number }) {
  const { palette, accentText } = useTheme()
  const live = accentText
  if (kind === 'ring') {
    return (
      <View style={{ width: size + 6, height: size + 6, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ position: 'absolute', width: size + 6, height: size + 6, borderRadius: size, borderWidth: 1, borderColor: live, opacity: 0.55 }} />
        <View style={{ width: size - 2, height: size - 2, borderRadius: size, backgroundColor: live }} />
      </View>
    )
  }
  const filled = kind === 'live' ? live : kind === 'red' ? palette.warn : 'transparent'
  const border = kind === 'hollow' ? palette.ink2 : filled
  return <View style={{ width: size, height: size, borderRadius: size, backgroundColor: filled, borderWidth: kind === 'hollow' ? 1.5 : 0, borderColor: border }} />
}

/** Dot and label: `GPS READY`, `LOCKING GPS · ±18 M`, `EASY · 5 KM`. */
export function StatusLine({ dot, label, tone = 'ink3', right, rightTone = 'ink3' }: { dot: DotKind; label: string; tone?: Tone; right?: string | null; rightTone?: Tone }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 }}>
        <View style={{ width: 14, alignItems: 'flex-start' }}>
          <Dot kind={dot} />
        </View>
        <Label tone={tone} numberOfLines={1} style={{ flexShrink: 1 }}>
          {label}
        </Label>
      </View>
      {right ? (
        <Label tone={rightTone} numberOfLines={1}>
          {right}
        </Label>
      ) : null}
    </View>
  )
}

/** The mark and a date or a name in expanded caps, at the top of home and Resume. */
export function HeaderRow({ title }: { title: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32 }}>
      <Mark size={20} />
      <Label tone="ink">{title}</Label>
    </View>
  )
}

export function Hairline({ style }: { style?: object }) {
  const { palette } = useTheme()
  return <View style={[{ height: 1, backgroundColor: palette.hair }, style]} />
}

/** A hairline row: label left in expanded caps, value right in words. `LOCATION  Asked at your first Start`. */
export function FactRow({ label, value, valueTone = 'ink2', onPress }: { label: string; value: ReactNode; valueTone?: Tone; onPress?: () => void }) {
  const { palette } = useTheme()
  const content = (
    <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderTopWidth: 1, borderTopColor: palette.hair2, paddingVertical: 12 }}>
      <Label tone="ink3">{label}</Label>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        {typeof value === 'string' ? (
          <Body size="secondary" tone={valueTone} style={{ textAlign: 'right' }}>
            {value}
          </Body>
        ) : (
          value
        )}
      </View>
    </View>
  )
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {content}
    </Pressable>
  ) : (
    content
  )
}

export interface FigureCell {
  value: string
  unit?: string
  label: string
  /** Draw the figure underlined: tap to edit. */
  editable?: boolean
  onPress?: () => void
  color?: string
  /** Set false to hide the figure's value (not measured). */
  muted?: boolean
}

/** Distance, time and pace in a hairline row: three 44 px figures with their labels underneath. */
export function FigureCells({ cells }: { cells: FigureCell[] }) {
  const { palette } = useTheme()
  return (
    <View style={{ flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: palette.hair }}>
      {cells.map((c, i) => {
        const inner = (
          <>
            <Figure value={c.value} unit={c.unit} size="row" editable={c.editable} color={c.muted ? palette.ink3 : c.color} />
            <Label tone="ink3" style={{ marginTop: 10 }}>
              {c.label}
            </Label>
          </>
        )
        const style = { flex: 1, paddingVertical: 18, paddingHorizontal: i === 0 ? 0 : 14, borderLeftWidth: i === 0 ? 0 : 1, borderLeftColor: palette.hair }
        return c.onPress ? (
          <Pressable key={c.label} accessibilityRole="button" accessibilityLabel={`${c.label}: ${c.value}`} onPress={c.onPress} style={style}>
            {inner}
          </Pressable>
        ) : (
          <View key={c.label} style={style}>
            {inner}
          </View>
        )
      })}
    </View>
  )
}

export { HEADLINE_PX, HEADLINE_LINE_EM, headlineSteps }

/**
 * A word headline ("Nothing planned.", "Settings", "Night run"): 56 px by default. The kit's Figure is for numerals (0.95 em line, no
 * descenders, 104 px); a word set in it clips its g, p and y and is twice the size intended.
 */
export function WordHeadline({ text, size = HEADLINE_PX, color, style }: { text: string; size?: number; color?: string; style?: StyleProp<ViewStyle> }) {
  const { palette } = useTheme()
  const { width, fontScale } = useWindowDimensions()
  const [avail, setAvail] = useState<number | null>(null)
  const steps = headlineSteps(size)
  const px = fitFigureSize({ value: text }, avail ?? width - 2 * gutter, fontScale, 'semibold', steps)
  const wraps = px === steps[steps.length - 1]
  return (
    <View style={style} onLayout={(e) => setAvail(e.nativeEvent.layout.width)} accessible accessibilityRole="header" accessibilityLabel={text}>
      <Text
        numberOfLines={wraps ? 2 : 1}
        style={{ fontFamily: fontFamily.numSemiBold, fontSize: px, lineHeight: Math.round(px * HEADLINE_LINE_EM), letterSpacing: -0.005 * px, color: color ?? palette.ink, includeFontPadding: false, paddingBottom: Math.round(px * 0.04) }}
      >
        {text}
      </Text>
    </View>
  )
}

/** A word headline: 56 px ("Easy 5 km", "Nothing planned."), or 44 as a row figure. */
export function WordFigure({ text, size = 'current', color }: { text: string; size?: 'current' | 'row'; color?: string }) {
  return <WordHeadline text={text} size={size === 'row' ? 44 : HEADLINE_PX} color={color} />
}

/**
 * "‹ RUNS": the back link of a detail screen, chevron and label in the same full ink. The chevron is drawn in the palette's solid
 * inverse colour: the translucent ink token rendered as a near-invisible hairline in the Svg stroke on the emulator.
 */
export function BackLink({ label, to, onPress }: { label: string; to: string; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${to}`} onPress={onPress} hitSlop={12} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
      <Svg width={16} height={16} viewBox="0 0 16 16">
        <Path d="M10 3L5 8l5 5" fill="none" stroke={palette.invBg} strokeWidth={2} strokeLinecap="square" />
      </Svg>
      <Label tone="ink">{label}</Label>
    </Pressable>
  )
}

/** The quiet body line (ink 2 by default) the screens use under a figure. */
export function Lead({ children, tone = 'ink2' }: { children: ReactNode; tone?: Tone }) {
  return <Body tone={tone}>{children}</Body>
}

/** A pill with a red outline and red words (Discard…): red is only for wrong, and a discard is the one thing here that cannot be undone. */
export function WarnPill({ label, onPress }: { label: string; onPress?: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ height: 56, paddingHorizontal: 20, borderRadius: 28, borderWidth: 1, borderColor: palette.warn, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? palette.hair2 : 'transparent' })}
    >
      <Body size="secondary" color={palette.warn} strong>
        {label}
      </Body>
    </Pressable>
  )
}
