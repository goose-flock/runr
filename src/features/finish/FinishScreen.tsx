// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Finish. The run is already saved when this screen opens. Above the fold: the name, three figures, the record, the
 * line, the feel and what happens next; below it: planned vs ran, splits, shoe, climb and energy. A time-only run has its own figures (2.1.5).
 */
import { useCallback, useEffect, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, checkInOptions, Egg, Figure, Label, Pill, Screen, Sheet, Slab, useTheme, useTone } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'
import { useRepos } from '@/app/_db'
import type { Feel, Run } from '../../data/repo'
import type { ShoeUsage } from '../../data/repo/shoe'
import { reprInstalled } from '../../flock/installed'
import { getTapTransport, getTransport, reportPending, sendRunNow } from '../../flock/outbox'
import { deviceTzOffsetMin, fmtClock, fmtDay, fmtDistance, fmtPace, fmtTimeOfDay, paceUnitLabel, unitsLabel, type Units } from '../../lib/format'
import { CentredCells } from '../target/ChoiceCells'
import { Hairline, FactRow, FigureCells, WordFigure } from '../ready/parts'
import { reprRow } from '../detail/logic'
import { planPhrase } from '../ready/planTitle'
import { RouteLine } from '../route/RouteLine'
import { TrimSheet } from '../trim/TrimSheet'
import { setDiscarded } from './discarded'
import { nextTimeLines, parseDistance, pickRecord, splitRows, type Bests } from './logic'
import { addTimedDistance } from './timedDistance'

const none: Bests = { efforts: [], longest: null }

/** "SUN 22 NOV" as "Sun 22 Nov". */
function titleDay(ms: number, tz: number): string {
  return fmtDay(ms, tz)
    .split(' ')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ')
}

export default function FinishScreen({ runId }: { runId: string }) {
  const repos = useRepos()
  const router = useRouter()
  const [run, setRun] = useState<Run | null | undefined>(undefined)
  const [units, setUnits] = useState<Units>('km')
  const [reporting, setReporting] = useState(true)
  const [reportingNibbl, setReportingNibbl] = useState(true)
  const [privacyOn, setPrivacyOn] = useState(true)
  const [record, setRecord] = useState<string | null>(null)
  const [reprMessage, setReprMessage] = useState<string | null>(null)
  const [shoes, setShoes] = useState<ShoeUsage[]>([])
  const [sheet, setSheet] = useState<null | 'rename' | 'shoe' | 'distance' | 'trim'>(null)
  const tz = deviceTzOffsetMin()

  const load = useCallback(async () => {
    const [r, s, shoeList] = await Promise.all([repos.runs.get(runId), repos.settings.all(), repos.shoes.list()])
    setRun(r)
    setUnits(s.units)
    setReporting(s.reportToRepr)
    setReportingNibbl(s.reportToNibbl)
    setPrivacyOn(s.privacyZoneM > 0)
    setShoes(shoeList)
    if (r && r.source === 'recorded' && r.distanceM > 0) {
      const [before, after] = await Promise.all([repos.runs.personalBests({ excludeRunId: runId }), repos.runs.personalBests()])
      setRecord(pickRecord(before ?? none, after ?? none, runId, s.units, tz))
    } else setRecord(null)
  }, [repos, runId, tz])

  useEffect(() => {
    // An async read of the database; the state is set after it resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  const done = useCallback(() => {
    void reportPending(repos, getTransport(), Date.now()).catch(() => {})
    router.replace('/')
  }, [repos, router])

  if (run === undefined) return <Screen mode="theme">{null}</Screen>
  if (run === null) {
    return (
      <Screen mode="theme" footer={<Slab label="Goes home" figure={{ value: 'Back' }} onPress={() => router.replace('/')} />}>
        <View style={{ marginTop: 48 }}>
          <WordFigure text="This run was deleted." />
        </View>
      </Screen>
    )
  }

  const timed = run.source === 'timed'
  const feel: Feel | null = run.feel ?? null
  const hasRepr = reprInstalled()
  const row = hasRepr || run.reportState === 'sent' ? reprRow(run) : null
  const willReport = hasRepr && reporting && row !== null && row.kind !== 'sent'
  const lines = nextTimeLines(feel, willReport)

  const setFeel = async (f: Feel) => {
    const next = feel === f ? null : f
    await repos.runs.update(run.id, { feel: next })
    setRun({ ...run, feel: next ?? undefined })
  }
  const discard = async () => {
    const prev = run.reportState
    const prevNibbl = run.nibblState
    await repos.runs.setReportState(run.id, 'none')
    await repos.runs.setNibblState(run.id, 'none')
    await repos.runs.remove(run.id)
    setDiscarded(run.id, prev, prevNibbl)
    router.replace('/')
  }
  const saveName = async (name: string) => {
    const n = name.trim()
    if (!n) return
    await repos.runs.update(run.id, { name: n })
    setRun({ ...run, name: n })
  }
  const saveShoe = async (shoeId: string | null) => {
    await repos.runs.update(run.id, { shoeId })
    setSheet(null)
    await load()
  }
  const saveDistance = async (m: number) => {
    await addTimedDistance(repos, run, m, reporting, reportingNibbl)
    setSheet(null)
    await load()
  }

  const sendToRepr = async () => {
    setReprMessage(null)
    const out = await sendRunNow(repos, run.id, getTapTransport(), Date.now())
    if (out.sent === 0) setReprMessage("Couldn't send it to Repr. The run waits, and you can tap again.")
    await load()
  }

  const shoe = shoes.find((s) => s.id === run.shoeId)
  const unit = unitsLabel(units)
  const hasLine = !timed && run.hasTrack

  return (
    <Screen mode="theme" scroll footer={<Slab label="Saves the run" figure={{ value: 'Done' }} onPress={done} />}>
      <View style={{ paddingTop: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 32 }}>
        <Label tone="ink">{`Finished · ${fmtTimeOfDay(run.endedAt, tz)}`}</Label>
        <Body size="secondary" tone="ink2">
          {titleDay(run.startedAt, tz)}
        </Body>
      </View>

      <Pressable accessibilityRole="button" accessibilityLabel={`${run.name ?? 'Run'}, tap to rename`} onPress={() => setSheet('rename')} style={{ marginTop: 20, marginBottom: 20 }}>
        <WordFigure text={run.name ?? 'Run'} />
      </Pressable>

      <FigureCells
        cells={
          timed
            ? [
                { value: fmtClock(run.movingMs), label: 'Time' },
                run.distanceM > 0
                  ? { value: fmtDistance(run.distanceM, units), unit, label: 'Distance', editable: true, onPress: () => setSheet('distance') }
                  : { value: 'Add', label: 'Distance', editable: true, onPress: () => setSheet('distance') },
                { value: fmtPace(run.avgPaceSecPerKm ?? null, units), unit: paceUnitLabel(units), label: 'Pace' },
              ]
            : [
                { value: fmtDistance(run.distanceM, units), unit, label: 'Distance' },
                { value: fmtClock(run.movingMs), label: 'Time' },
                { value: fmtPace(run.avgPaceSecPerKm ?? null, units), unit: paceUnitLabel(units), label: 'Pace' },
              ]
        }
      />

      {record ? <RecordLine text={record} /> : null}

      {hasLine ? (
        <View>
          <View style={{ marginTop: 16 }}>
            <RouteLine runId={run.id} height={220} variant="full" end="done" />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
            {privacyOn && run.distanceM >= 1000 ? (
              <Body size="secondary" tone="ink3">
                First and last 200 m hidden
              </Body>
            ) : (
              <View />
            )}
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <TextButton label="Trim end" onPress={() => setSheet('trim')} />
              <Label tone="ink3" style={{ alignSelf: 'center' }}>
                ·
              </Label>
              <TextButton label="Discard" onPress={() => void discard()} />
            </View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', minHeight: 44, marginTop: 8 }}>
          <TextButton label="Discard" onPress={() => void discard()} />
        </View>
      )}

      <View style={{ marginTop: 16 }}>
        <Label tone="ink3">How did that feel?</Label>
        <View style={{ marginTop: 12 }}>
          <CentredCells options={checkInOptions} value={feel} onChange={(f) => void setFeel(f)} columns={2} height={52} accessibilityLabel="How did that feel" />
        </View>
      </View>

      {lines.length ? (
        <View style={{ marginTop: 24 }}>
          <Label tone="ink3">Next time</Label>
          <View style={{ marginTop: 12, gap: 12 }}>
            {lines.map((l) => (
              <Body key={l.text} size={l.size === 'small' ? 'secondary' : 'body'} tone={l.tone} style={l.size === 'small' ? { fontSize: 13, lineHeight: 18 } : undefined}>
                {l.text}
              </Body>
            ))}
          </View>
        </View>
      ) : null}

      <BelowTheFold run={run} units={units} shoeName={shoe?.name ?? null} onShoe={() => setSheet('shoe')} reprMessage={reprMessage} onSendToRepr={() => void sendToRepr()} />

      <RenameSheet visible={sheet === 'rename'} initial={run.name ?? ''} onClose={() => setSheet(null)} onSave={(n) => void saveName(n).then(() => setSheet(null))} />
      <ShoeSheet visible={sheet === 'shoe'} shoes={shoes} current={run.shoeId ?? null} onClose={() => setSheet(null)} onPick={(id) => void saveShoe(id)} />
      <DistanceSheet visible={sheet === 'distance'} units={units} onClose={() => setSheet(null)} onSave={(m) => void saveDistance(m)} />
      <TrimSheet
        runId={run.id}
        visible={sheet === 'trim'}
        onClose={() => setSheet(null)}
        onTrimmed={() => {
          setSheet(null)
          void load()
        }}
      />
    </Screen>
  )
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }}>
      <Label tone="ink2">{label}</Label>
    </Pressable>
  )
}

function RecordLine({ text }: { text: string }) {
  const tone = useTone()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16 }}>
      <Egg state="done" size={18} label={null} />
      <Body tone="accent" style={{ flex: 1, color: tone('accent') }}>
        {text}
      </Body>
    </View>
  )
}

function BelowTheFold({ run, units, shoeName, onShoe, reprMessage, onSendToRepr }: { run: Run; units: Units; shoeName: string | null; onShoe: () => void; reprMessage: string | null; onSendToRepr: () => void }) {
  const tone = useTone()
  const { palette } = useTheme()
  const rows = splitRows(run.splits, units)
  const s = run.summary
  const repr = reprInstalled() || run.reportState === 'sent' ? reprRow(run) : null
  return (
    <View style={{ marginTop: 32 }}>
      {run.plan ? (
        <Body size="secondary" tone="ink2" style={{ marginBottom: 24 }}>
          {`Planned ${planPhrase(run.plan, units)} · ran ${fmtClock(run.movingMs)}`}
        </Body>
      ) : null}
      {rows.length ? (
        <View style={{ marginBottom: 24 }}>
          <Label tone="ink3">Splits</Label>
          {rows.map((r) => (
            <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderBottomWidth: 1, borderBottomColor: palette.hair2, gap: 12 }}>
              <Label tone={r.fastest ? 'accent' : 'ink3'} style={{ width: 96 }}>
                {r.label}
              </Label>
              <View style={{ flex: 1, height: 3, backgroundColor: palette.hair2 }}>
                <View style={{ height: 3, width: `${Math.round(r.bar * 100)}%`, backgroundColor: r.fastest ? tone('accent') : palette.ink3 }} />
              </View>
              <View style={{ width: 84, alignItems: 'flex-end' }}>
                <Figure value={r.pace} size="list" color={r.fastest ? tone('accent') : undefined} />
              </View>
            </View>
          ))}
        </View>
      ) : null}
      <FactRow label="Shoe" value={shoeName ?? 'No shoe'} valueTone={shoeName ? 'ink' : 'ink3'} onPress={onShoe} />
      {repr ? (
        <FactRow
          label="Repr"
          valueTone={repr.kind === 'sent' ? 'flock' : 'ink2'}
          value={
            repr.kind === 'sent' ? (
              'Sent to Repr'
            ) : (
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Pill label="Send to Repr" height={44} onPress={onSendToRepr} />
                {reprMessage ? (
                  <Body size="secondary" tone="ink2" accessibilityLiveRegion="polite" style={{ textAlign: 'right' }}>
                    {reprMessage}
                  </Body>
                ) : null}
              </View>
            )
          }
        />
      ) : null}
      {s.elevationGainM > 0 || s.elevationLossM > 0 ? <FactRow label="Climb" value={`+${s.elevationGainM} m · −${s.elevationLossM} m`} /> : null}
      {s.caloriesKcal ? (
        <FactRow
          label="Energy"
          value={
            <View style={{ alignItems: 'flex-end' }}>
              <Body size="secondary" tone="ink2">{`About ${Math.round(s.caloriesKcal).toLocaleString('en-US')} kcal, estimated`}</Body>
              {s.calorieUsedDefaultWeight ? (
                <Body size="secondary" tone="ink3">
                  {`${s.calorieWeightKg} kg default`}
                </Body>
              ) : null}
            </View>
          }
        />
      ) : null}
      <Hairline />
    </View>
  )
}

function RenameSheet({ visible, initial, onClose, onSave }: { visible: boolean; initial: string; onClose: () => void; onSave: (name: string) => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} scroll={false}>
      {visible ? <RenameForm initial={initial} onSave={onSave} /> : null}
    </Sheet>
  )
}

function RenameForm({ initial, onSave }: { initial: string; onSave: (name: string) => void }) {
  const { palette } = useTheme()
  const [text, setText] = useState(initial)
  return (
    <View>
      <Label tone="ink3">Name this run</Label>
      <TextInput
        value={text}
        onChangeText={setText}
        autoFocus
        maxLength={60}
        returnKeyType="done"
        onSubmitEditing={() => onSave(text)}
        accessibilityLabel="Run name"
        style={{ marginTop: 16, height: 56, fontFamily: fontFamily.wordMedium, fontSize: 28, color: palette.ink, borderBottomWidth: 1, borderBottomColor: palette.hair }}
      />
      <View style={{ marginTop: 24, alignItems: 'flex-start' }}>
        <Pill label="Save name" inverted onPress={() => onSave(text)} />
      </View>
    </View>
  )
}

function ShoeSheet({ visible, shoes, current, onClose, onPick }: { visible: boolean; shoes: ShoeUsage[]; current: string | null; onClose: () => void; onPick: (id: string | null) => void }) {
  const active = shoes.filter((s) => s.status !== 'retired')
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Label tone="ink3">Shoe</Label>
      <View style={{ marginTop: 12 }}>
        <ShoeRow label="No shoe" on={current === null} onPress={() => onPick(null)} />
        {active.map((s) => (
          <ShoeRow key={s.id} label={s.name} on={current === s.id} onPress={() => onPick(s.id)} />
        ))}
      </View>
    </Sheet>
  )
}

function ShoeRow({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={onPress} style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: palette.hair2 }}>
      <Body strong={on}>{label}</Body>
      {on ? <Egg state="done" size={16} label={null} /> : null}
    </Pressable>
  )
}

function DistanceSheet({ visible, units, onClose, onSave }: { visible: boolean; units: Units; onClose: () => void; onSave: (m: number) => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} scroll={false}>
      {visible ? <DistanceForm units={units} onSave={onSave} /> : null}
    </Sheet>
  )
}

function DistanceForm({ units, onSave }: { units: Units; onSave: (m: number) => void }) {
  const { palette } = useTheme()
  const [text, setText] = useState('')
  const parsed = parseDistance(text, units)
  return (
    <View>
      <Label tone="ink3">Add distance</Label>
      <Body tone="ink2" style={{ marginTop: 8 }}>
        Runr measured the time only. Type the distance if you know it.
      </Body>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12, marginTop: 16 }}>
        <TextInput
          value={text}
          onChangeText={setText}
          autoFocus
          keyboardType="decimal-pad"
          accessibilityLabel={`Distance in ${units}`}
          placeholder="0.0"
          placeholderTextColor={palette.ink3}
          style={{ flex: 1, height: 64, fontFamily: fontFamily.numSemiBold, fontSize: 44, color: palette.ink, borderBottomWidth: 1, borderBottomColor: palette.hair }}
        />
        <Label tone="ink3" style={{ paddingBottom: 14 }}>
          {unitsLabel(units)}
        </Label>
      </View>
      <View style={{ marginTop: 24, alignItems: 'flex-start' }}>
        <Pill label={parsed ? `Save ${fmtDistance(parsed, units)} ${units}` : 'Save distance'} inverted onPress={() => parsed && onSave(parsed)} />
      </View>
    </View>
  )
}
