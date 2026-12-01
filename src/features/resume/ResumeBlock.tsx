// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** The Resume screen's content on home: your run stopped at 11:08, what was saved, the line so far. */
import { View } from 'react-native'
import { Body, Label, useTheme } from '@goose/ui-native'
import type { TrackPoint } from '../../engine/types'
import { fmtClock, fmtDistance, fmtPace, paceUnitLabel, unitsLabel, type Units } from '../../lib/format'
import { RouteLine } from '../route/RouteLine'
import { agoText, gapText } from '../ready/homeLogic'
import { FigureCells, Hairline, WordFigure } from '../ready/parts'
import { shortTime } from '../running/view'

export interface ResumeInfo {
  distanceM: number
  movingMs: number
  savedAt: number
  track: TrackPoint[]
}

export function ResumeBlock({ info, now, units, tzOffsetMin }: { info: ResumeInfo; now: number; units: Units; tzOffsetMin: number }) {
  const { palette } = useTheme()
  const stoppedAt = shortTime(info.savedAt, tzOffsetMin)
  const pace = info.distanceM > 0 ? info.movingMs / 1000 / (info.distanceM / 1000) : null
  return (
    <View>
      <View style={{ marginTop: 48 }}>
        <Label tone="ink3">Run interrupted</Label>
      </View>
      <View style={{ marginTop: 16 }}>
        <WordFigure text={`Your run stopped at ${stoppedAt}.`} />
      </View>
      <Body tone="ink2" style={{ marginTop: 24 }}>
        The phone restarted or Runr was closed. Saved up to {stoppedAt}. Resume marks the {gapText(now - info.savedAt)} in between as a gap.
      </Body>
      <View style={{ marginTop: 32 }}>
        <FigureCells
          cells={[
            { value: fmtDistance(info.distanceM, units), unit: unitsLabel(units), label: 'Distance' },
            { value: fmtClock(info.movingMs), label: 'Time' },
            { value: fmtPace(pace, units), unit: paceUnitLabel(units), label: 'Pace' },
          ]}
        />
      </View>
      <View style={{ height: 200, marginTop: 8 }}>
        <RouteLine track={info.track} height={200} end="now" variant="full" />
      </View>
      <Hairline />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 16 }}>
        <Label tone="ink3">{`Stopped here, ${stoppedAt}`}</Label>
        <Label tone="ink3">{agoText(now - info.savedAt)}</Label>
      </View>
      <View style={{ height: 1, backgroundColor: palette.ground }} />
    </View>
  )
}
