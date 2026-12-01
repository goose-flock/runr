// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Body, Figure, Label, Sheet, useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'
import { useRepos } from '../../app/_db'
import type { TrackPoint } from '../../engine/types'
import { fmtClock, fmtDistance, unitsLabel } from '../../lib/format'
import { SheetBody } from '../target/SheetSlab'
import { stepEnd, trimFinished, trimRange } from './trim'
import { trimRun } from './trimRun'

/** Trim end sheet: the new end as a 44 px figure pair, "-1 min" / "+1 min" over the track's points
 *  (the last 30 minutes, never before half the run), slab "Trim to 15.80 km". */
export interface TrimSheetProps {
  runId: string
  visible: boolean
  onClose(): void
  onTrimmed(): void
}

function StepButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled: boolean }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === '-1 min' ? 'End one minute earlier' : 'End one minute later'}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 64,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: palette.hair,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
        opacity: disabled ? 0.35 : 1,
      })}
    >
      <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 17, color: palette.ink, includeFontPadding: false }}>{label}</Text>
    </Pressable>
  )
}

export function TrimSheet({ runId, visible, onClose, onTrimmed }: TrimSheetProps) {
  const repos = useRepos()
  const [track, setTrack] = useState<TrackPoint[] | null>(null)
  const [units, setUnits] = useState<'km' | 'mi'>('km')
  const [weightKg, setWeightKg] = useState<number | null>(null)
  const [idx, setIdx] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) return
    let live = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null)
    void (async () => {
      try {
        const [t, s] = await Promise.all([repos.runs.track(runId), repos.settings.all()])
        if (!live) return
        setTrack(t)
        setUnits(s.units)
        setWeightKg(s.weightKg)
        setIdx(t.length - 1)
      } catch {
        if (live) setError("This run's line couldn't be read.")
      }
    })()
    return () => {
      live = false
    }
  }, [visible, repos, runId])

  const range = useMemo(() => (track ? trimRange(track) : null), [track])
  const splitDistanceM = units === 'mi' ? 1609.344 : 1000
  // The preview is the real result: the same replay the slab will write.
  const preview = useMemo(() => {
    if (!track || !range) return null
    try {
      return trimFinished(track, track[idx].timestamp, { weightKg, splitDistanceM })
    } catch {
      return null
    }
  }, [track, range, idx, weightKg, splitDistanceM])

  const apply = async () => {
    if (!track || !preview || busy) return
    setBusy(true)
    try {
      await trimRun(repos, runId, track[idx].timestamp, { weightKg, splitDistanceM })
      onTrimmed()
      onClose()
    } catch {
      setError("The run couldn't be trimmed.")
    } finally {
      setBusy(false)
    }
  }

  const distance = preview ? fmtDistance(preview.summary.distanceM, units) : '0.00'
  return (
    <Sheet visible={visible} onClose={onClose} scroll={false}>
      <SheetBody
        slab={{
          label: range ? 'Moves the end of the run' : 'Nothing to trim',
          figure: { value: preview ? `Trim to ${distance} ${units}` : 'Trim' },
          onPress: preview && idx !== (track?.length ?? 0) - 1 ? apply : undefined,
        }}
      >
        <Label tone="ink">Trim end</Label>
        <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>
          For the run you forgot to stop. Everything after the new end is removed. Name, feel and shoe stay.
        </Body>
        {error ? (
          <Body tone="warn" style={{ marginTop: 16 }}>
            {error}
          </Body>
        ) : null}
        {track && !range ? (
          <Body tone="ink2" style={{ marginTop: 16 }}>
            This run is too short to trim.
          </Body>
        ) : null}
        {range && preview ? (
          <>
            <View style={{ flexDirection: 'row', gap: 24, marginTop: 20, alignItems: 'flex-end' }}>
              <View>
                <Figure value={distance} unit={unitsLabel(units)} size="row" />
                <Label tone="ink3" style={{ marginTop: 4 }}>
                  Distance
                </Label>
              </View>
              <View>
                <Figure value={fmtClock(preview.summary.movingMs)} size="row" />
                <Label tone="ink3" style={{ marginTop: 4 }}>
                  Time
                </Label>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 20 }}>
              <StepButton label="-1 min" disabled={idx <= range.min} onPress={() => setIdx((i) => stepEnd(track!, i, -1))} />
              <StepButton label="+1 min" disabled={idx >= range.max} onPress={() => setIdx((i) => stepEnd(track!, i, 1))} />
            </View>
          </>
        ) : null}
      </SheetBody>
    </Sheet>
  )
}
