// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, View } from 'react-native'
import { Figure, Label, useTheme, type Tone } from '@goose/ui-native'
import type { RowFigure } from '../runs/logic'

export interface FigureCell {
  figure: RowFigure | null
  label: string
  /** Tone of the label under the figure: 'accent' for a new record. */
  tone?: Tone
  /** Figure colour override (Air for a new record). */
  accent?: boolean
  /** Makes the cell a button (a record opens its run). */
  onPress?: () => void
}

/**
 * Three 44 px figures in a hairline row, labels under each (Run detail, Finish's twin, the records row). Content-width cells with a hairline
 * between them, a hairline above and below.
 */
export function FigureRow({ cells }: { cells: FigureCell[] }) {
  const { palette, accentText } = useTheme()
  return (
    <View style={{ flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: palette.hair }}>
      {cells.map((c, i) => (
        <Pressable
          key={i}
          accessible
          accessibilityRole={c.onPress ? 'button' : undefined}
          accessibilityLabel={`${c.label}: ${c.figure ? `${c.figure.value} ${c.figure.unit ?? ''}`.trim() : 'none yet'}`}
          disabled={!c.onPress}
          onPress={c.onPress}
          style={{ flexGrow: 1, flexShrink: 1, paddingVertical: 14, paddingRight: 10, paddingLeft: i === 0 ? 0 : 14, borderLeftWidth: i === 0 ? 0 : 1, borderLeftColor: palette.hair }}
        >
          {/* one fixed-height box, figure at its bottom: a cell whose figure stepped down to 36 or 30 keeps its label on the same line as the others */}
          <View style={{ minHeight: 52, justifyContent: 'flex-end' }}>
            {c.figure ? (
              <Figure value={c.figure.value} unit={c.figure.unit} size="row" fit steps={[44, 36, 30]} color={c.accent ? accentText : undefined} />
            ) : (
              <Figure value="–" size="row" color={palette.ink3} />
            )}
          </View>
          <Label tone={c.tone ?? 'ink3'} style={{ marginTop: 6 }}>
            {c.label}
          </Label>
        </Pressable>
      ))}
    </View>
  )
}
