// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useMemo, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { Body, checkInOptions, Figure, Label, Pill, Screen, useTheme, type FeelValue } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'
import { useRepos } from '../../app/_db'
import type { Run } from '../../data/repo/run'
import type { ShoeUsage } from '../../data/repo/shoe'
import { defaultRunName } from '../../engine/naming'
import { splitQuality } from '../../engine/analysis'
import type { TrackPoint } from '../../engine/types'
import { getTapTransport, sendRunNow } from '../../flock/outbox'
import { deviceTzOffsetMin, fmtClock, fmtDay, fmtDistance, fmtPace, fmtTimeOfDay, paceUnitLabel, unitsLabel, type Units } from '../../lib/format'
import { shareFile } from '../../lib/share'
import { exportGpx } from '../../import'
import { RouteLine } from '../route/RouteLine'
import { lineHidden } from '../route/privacy'
import { offerUndo } from '../runs/undo'
import { TrimSheet } from '../trim/TrimSheet'
import { trimRange } from '../trim/trim'
import { FactRow } from './FactRow'
import { FigureRow } from './FigureRow'
import { reprInstalled } from '../../flock/installed'
import { climbLine, effortRows, energyLine, exportFileName, gpsLine, lapRows, reprRow, shoeLine, sourceLine, splitSentence, splitsModel, terrainWord } from './logic'
import { MenuRow, MenuSheet, RenameSheet, ShoeSheet } from './Sheets'
import { WordHeadline, BackLink } from '../ready/parts'
import { CentredCells } from '../target/ChoiceCells'

type State =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; run: Run; track: TrackPoint[]; shoes: ShoeUsage[]; units: Units; zoneM: number }

/** Run detail. No slab: there is no share poster yet. */
export function RunDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const repos = useRepos()
  const { palette, accentText } = useTheme()
  const [s, setS] = useState<State>({ status: 'loading' })
  const [menu, setMenu] = useState(false)
  const [rename, setRename] = useState(false)
  const [shoeSheet, setShoeSheet] = useState(false)
  const [trim, setTrim] = useState(false)
  const [notes, setNotes] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const tz = deviceTzOffsetMin()

  const load = useCallback(async () => {
    try {
      const run = await repos.runs.get(id)
      if (!run) return setS({ status: 'missing' })
      const [track, shoes, settings] = await Promise.all([repos.runs.track(id), repos.shoes.list(), repos.settings.all()])
      setNotes(run.notes ?? '')
      setS({ status: 'ready', run, track, shoes, units: settings.units, zoneM: settings.privacyZoneM })
    } catch {
      setS({ status: 'missing' })
    }
  }, [repos, id])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const ready = s.status === 'ready' ? s : null
  const derived = useMemo(() => {
    if (!ready) return null
    const { run, track, units } = ready
    return {
      gaps: run.summary.quality.gaps,
      splits: splitsModel(run.splits, run.summary.splitDistanceM),
      sentence: splitSentence(splitQuality(run.splits), units),
      laps: lapRows(run.summary.laps, units),
      efforts: effortRows(run.summary.bestEfforts),
      gps: gpsLine(run.summary, track, run.source, units),
    }
  }, [ready])
  if (s.status === 'loading') return <Screen mode="theme" scroll={false}>{null}</Screen>
  if (s.status === 'missing' || !ready || !derived) {
    return (
      <Screen mode="theme" scroll={false}>
        <View style={{ paddingTop: 32, gap: 16, alignItems: 'flex-start' }}>
          <Body size="display">This run was deleted.</Body>
          <Pill label="Back" height={44} onPress={() => (router.canGoBack() ? router.back() : router.replace('/runs'))} />
        </View>
      </Screen>
    )
  }

  const { run, track, shoes, units, zoneM } = ready
  const name = run.name?.trim() || defaultRunName(run.startedAt, tz)
  const shoe = shoes.find((x) => x.id === run.shoeId) ?? null
  const repr = reprInstalled() || run.reportState === 'sent' ? reprRow(run) : null
  const src = sourceLine(run.source)
  const climb = climbLine(run.summary)
  const terrain = terrainWord(run.summary)
  const energy = energyLine(run.summary)
  const canTrim = run.source === 'recorded' && run.reportState !== 'sent' && trimRange(track) !== null
  const hasLine = track.length > 0
  const timeOnly = run.source === 'timed' && !(run.distanceM > 0)

  const back = () => (router.canGoBack() ? router.back() : router.replace('/runs'))
  const patch = async (p: Parameters<typeof repos.runs.update>[1]) => {
    await repos.runs.update(run.id, p)
    await load()
  }

  const doExport = async () => {
    setMenu(false)
    try {
      await shareFile(exportFileName(name, run.startedAt, tz), 'application/gpx+xml', exportGpx({ name, startedAt: run.startedAt, track }))
    } catch {
      setMessage("The file couldn't be shared.")
    }
  }

  const doDelete = async () => {
    setMenu(false)
    await repos.runs.remove(run.id)
    offerUndo('Run deleted', run.id)
    back()
  }

  const sendToRepr = async () => {
    setMessage(null)
    const out = await sendRunNow(repos, run.id, getTapTransport(), Date.now())
    if (out.sent === 0) setMessage("Couldn't send it to Repr. The run waits, and you can tap again.")
    await load()
  }

  const figures = [
    ...(timeOnly ? [] : [{ figure: { value: fmtDistance(run.distanceM, units), unit: unitsLabel(units) }, label: 'Distance' }]),
    { figure: { value: fmtClock(run.movingMs) }, label: 'Time' },
    ...(timeOnly ? [] : [{ figure: { value: fmtPace(run.avgPaceSecPerKm ?? null, units), unit: paceUnitLabel(units) }, label: 'Pace' }]),
  ]
  const { splits, laps, efforts, sentence, gps } = derived
  const unitWord = splits.unit === 'mi' ? 'mile' : 'kilometre'

  return (
    <Screen mode="theme" scroll>
      {/* header: back left, date right, the menu */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingTop: 8 }}>
        <BackLink label="Runs" to="Runs" onPress={back} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Label tone="ink3">
            {fmtDay(run.startedAt, tz)} · {fmtTimeOfDay(run.startedAt, tz)}
          </Label>
          <Pressable accessibilityRole="button" accessibilityLabel="More" onPress={() => setMenu(true)} hitSlop={8} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontFamily: fontFamily.wordSemiBold, fontSize: 22, color: palette.ink, includeFontPadding: false }}>⋯</Text>
          </Pressable>
        </View>
      </View>

      <Pressable accessibilityRole="button" accessibilityLabel={`${name}. Tap to rename`} onPress={() => setRename(true)} style={{ marginTop: 4 }}>
        <WordHeadline text={name} />
      </Pressable>

      {hasLine ? (
        <View style={{ marginTop: 20 }}>
          <RouteLine track={track} gaps={derived.gaps} height={260} variant="full" privacy={zoneM > 0} />
          {/* a hidden line already says why in its own place: no second line about the zone */}
          {lineHidden(run.distanceM, zoneM) ? null : (
            <View style={{ borderTopWidth: 1, borderTopColor: palette.hair2, paddingTop: 10 }}>
              <Body size="secondary" tone="ink3">
                {zoneM > 0 ? `Privacy zone on: the first and last ${zoneM} m are hidden.` : 'Privacy zone off.'}
              </Body>
            </View>
          )}
        </View>
      ) : null}

      <View style={{ marginTop: 20 }}>
        <FigureRow cells={figures} />
      </View>

      <View style={{ marginTop: 12 }}>
        {gps ? <FactRow label="GPS" value={gps} /> : null}
        {energy ? <FactRow label="Energy" value={energy} /> : null}
        <FactRow label="Shoe" value={shoeLine(shoe, units)} onPress={() => setShoeSheet(true)} hint="Choose the shoe for this run" />
        {climb ? <FactRow label="Climb" value={climb} /> : null}
        {terrain ? <FactRow label="Terrain" value={terrain} /> : null}
        <FactRow label="Feel">
          <CentredCells
            options={checkInOptions}
            value={run.feel ?? null}
            onChange={(v: FeelValue) => void patch({ feel: v === run.feel ? null : v })}
            height={48}
            accessibilityLabel="How did that feel?"
          />
        </FactRow>
        <FactRow label="Notes">
          <TextInput
            value={notes}
            onChangeText={setNotes}
            onBlur={() => {
              const next = notes.trim()
              if (next !== (run.notes ?? '')) void patch({ notes: next || null })
            }}
            multiline
            placeholder="Add a note"
            placeholderTextColor={palette.ink3}
            accessibilityLabel="Notes"
            style={{ minHeight: 48, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17, padding: 0, textAlignVertical: 'top' }}
          />
        </FactRow>
        {src ? <FactRow label="Source" value={src} /> : null}
        {repr ? (
          <FactRow
            label="Repr"
            value={repr.kind === 'sent' ? 'Sent to Repr' : repr.kind === 'waiting' ? 'Not sent yet' : undefined}
            tone={repr.kind === 'sent' ? 'flock' : 'ink2'}
            right={repr.kind === 'sent' ? undefined : <Pill label="Send to Repr" height={44} onPress={() => void sendToRepr()} />}
          />
        ) : null}
        {message ? (
          <Body size="secondary" tone="ink2" accessibilityLiveRegion="polite" style={{ paddingBottom: 8 }}>
            {message}
          </Body>
        ) : null}
      </View>

      {splits.rows.length > 0 ? (
        <View style={{ marginTop: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <Label tone="ink3">Splits</Label>
            {splits.fastest ? <Label tone="accent">{splits.fastest}</Label> : null}
          </View>
          <Body size="secondary" tone="ink3" style={{ marginTop: 6, marginBottom: 8 }}>
            {`Longer bar, faster ${unitWord}.`}
          </Body>
          {splits.rows.map((r, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 42, borderTopWidth: 1, borderTopColor: palette.hair2 }}>
              <Label tone="ink3" style={{ width: 40 }}>
                {r.label}
              </Label>
              <View style={{ flex: 1 }}>
                <View style={{ width: `${Math.round(r.bar * 100)}%`, height: 12, backgroundColor: r.fastest ? accentText : palette.hair }} accessibilityElementsHidden />
              </View>
              <Figure value={r.pace} unit={paceUnitLabel(splits.unit)} size="list" color={r.fastest ? undefined : r.partial ? palette.ink3 : undefined} />
            </View>
          ))}
          {sentence ? (
            <Body size="secondary" tone="ink2" style={{ marginTop: 12 }}>
              {sentence}
            </Body>
          ) : null}
        </View>
      ) : null}

      {laps.length > 0 ? (
        <View style={{ marginTop: 24 }}>
          <Label tone="ink3" style={{ marginBottom: 4 }}>
            Laps
          </Label>
          {laps.map((l) => (
            <FactRow key={l.label} label={l.label} value={l.value} />
          ))}
        </View>
      ) : null}

      {efforts.length > 0 ? (
        <View style={{ marginTop: 24 }}>
          <Label tone="ink3" style={{ marginBottom: 4 }}>
            Best efforts in this run
          </Label>
          {efforts.map((e) => (
            <FactRow key={e.label} label={e.label} value={e.value} />
          ))}
        </View>
      ) : null}

      <MenuSheet visible={menu} onClose={() => setMenu(false)}>
        {hasLine ? <MenuRow label="Export GPX" sub="The whole track" onPress={() => void doExport()} /> : null}
        {canTrim ? (
          <MenuRow
            label="Trim end"
            sub="For a run you forgot to stop"
            onPress={() => {
              setMenu(false)
              setTrim(true)
            }}
          />
        ) : null}
        <MenuRow label="Delete" tone="warn" onPress={() => void doDelete()} />
      </MenuSheet>
      <RenameSheet
        visible={rename}
        name={run.name?.trim() ?? ''}
        onClose={() => setRename(false)}
        onSave={(n) => {
          setRename(false)
          void patch({ name: n || null })
        }}
      />
      <ShoeSheet
        visible={shoeSheet}
        shoes={shoes}
        current={run.shoeId ?? null}
        units={units}
        onClose={() => setShoeSheet(false)}
        onPick={(sid) => {
          setShoeSheet(false)
          void patch({ shoeId: sid })
        }}
      />
      <TrimSheet runId={run.id} visible={trim} onClose={() => setTrim(false)} onTrimmed={() => void load()} />
    </Screen>
  )
}
