// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, View } from 'react-native'
import { Body, Figure, Label, Sheet, Stepper, Switch, useTheme } from '@goose/ui-native'
import type { RunPlan } from '@goose/flock-events'
import { useRepos } from '../../app/_db'
import { planForToday, type PendingPlan } from '../../flock/inbox'
import { deviceTzOffsetMin, paceUnitLabel } from '../../lib/format'
import { planTitle } from '../ready/planTitle'
import { CentredCells, CentredChips } from './ChoiceCells'
import { NumberField } from './NumberField'
import { SheetBody } from './SheetSlab'
import { targetPlan, type PaceRange, type TargetChoice } from './plan'
import {
  choiceWords,
  DISTANCE_PRESETS,
  draftFromChoice,
  draftToChoice,
  defaultDraft,
  OTHER,
  RUN_WALK_PRESETS,
  rangeText,
  runWalkKey,
  runWalkLabel,
  stepPace,
  TIME_PRESETS_MIN,
  usualPaceRange,
  type Draft,
  type TargetMode,
} from './presets'

/** The Set a target sheet: Time | Distance | Run / walk, presets, an
 *  optional pace alert, and a slab that starts the run through `onStart(plan)`. */
export interface TargetSheetProps {
  visible: boolean
  onClose(): void
  /** The waiting Repr plan, for the slab label "Replaces today's Easy 5 km" and the pace range; null without one. */
  today: PendingPlan | null
  units: 'km' | 'mi'
  onStart(plan: RunPlan): void
}

/** The pace alert's starting range when there is no plan and no history to take it from: 6:00 to 6:30 per km. Both ends are stepped from there. */
const DEFAULT_PACE_RANGE: PaceRange = [360, 390]

const MODES = [
  { value: 'time', label: 'Time' },
  { value: 'distance', label: 'Distance' },
  { value: 'run_walk', label: 'Run / walk' },
] as const

export function TargetSheet({ visible, onClose, today, units, onStart }: TargetSheetProps) {
  const repos = useRepos()
  const { palette } = useTheme()
  const [draft, setDraft] = useState<Draft>(() => defaultDraft(units))
  const [usual, setUsual] = useState<PaceRange | null>(null)
  const [range, setRange] = useState<PaceRange | null>(null)
  const [alertOn, setAlertOn] = useState(true)
  const [editing, setEditing] = useState(false)

  // Today's Repr plan decides the label and (if it has one) the range; computed when the sheet opens.
  // eslint-disable-next-line react-hooks/purity
  const todayPlan = useMemo(() => (visible ? planForToday(today, Date.now(), deviceTzOffsetMin()) : null), [visible, today])

  useEffect(() => {
    if (!visible) return
    let live = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEditing(false)
    setAlertOn(true)
    void (async () => {
      try {
        const last = await repos.local.get<TargetChoice | null>('ui.lastTarget', null)
        const rows = await repos.runs.list({ limit: 10 })
        if (!live) return
        setDraft(last && typeof last === 'object' && 'kind' in last ? draftFromChoice(last, units) : defaultDraft(units))
        setUsual(usualPaceRange(rows.map((r) => r.avgPaceSecPerKm)))
      } catch {
        if (live) setDraft(defaultDraft(units))
      }
    })()
    return () => {
      live = false
    }
  }, [visible, repos, units])

  // The range: today's Repr plan, else your usual easy pace; the runner's edits win while the sheet is open.
  const base: PaceRange | null = todayPlan?.paceRangeSecPerKm ?? usual
  const shown = range ?? base
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!visible) setRange(null)
  }, [visible])

  const choice = draftToChoice(draft, units)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const setChoice = (mode: TargetMode, key: string) => setDraft((d) => ({ ...d, choice: { ...d.choice, [mode]: key } }))
  const key = draft.choice[draft.mode]

  const start = () => {
    if (!choice) return Keyboard.dismiss()
    void repos.local.set('ui.lastTarget', choice).catch(() => {})
    onStart(targetPlan(choice, todayPlan, alertOn && shown ? shown : null))
    onClose()
  }

  const presets =
    draft.mode === 'time'
      ? [...TIME_PRESETS_MIN.map((m) => ({ value: String(m), label: `${m} min` })), { value: OTHER, label: 'Other' }]
      : draft.mode === 'distance'
        ? [...DISTANCE_PRESETS[units].map((v) => ({ value: String(v), label: `${v} ${units}` })), { value: OTHER, label: 'Other' }]
        : [...RUN_WALK_PRESETS.map((p) => ({ value: runWalkKey(p), label: runWalkLabel(p.runMin, p.walkMin, p.reps) })), { value: OTHER, label: 'Other' }]

  const slabLabel = !choice ? 'Enter a number first' : todayPlan ? `Replaces today's ${planTitle(todayPlan, units)}` : 'Starts the run'

  return (
    <Sheet visible={visible} onClose={onClose} scroll={false}>
      <SheetBody
        slab={{
          label: slabLabel,
          figure: { value: choice ? `Start · ${choiceWords(choice, units)}` : 'Start' },
          onPress: choice ? start : undefined,
          accessibilityLabel: choice ? `Start, ${choiceWords(choice, units)}` : 'Start, enter a number first',
        }}
      >
        <Label tone="ink">Set a target</Label>
        <View style={{ marginTop: 16 }}>
          <CentredCells options={MODES} value={draft.mode} onChange={(m) => set({ mode: m })} height={48} accessibilityLabel="Kind of target" />
        </View>
        <View style={{ marginTop: 16 }}>
          <CentredChips options={presets} value={key} onChange={(v) => setChoice(draft.mode, v)} accessibilityLabel="Presets" />
        </View>

        {key === OTHER ? (
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
            {draft.mode === 'time' ? <NumberField label="Minutes" value={draft.timeMin} onChange={(v) => set({ timeMin: v })} placeholder="40" onSubmit={start} /> : null}
            {draft.mode === 'distance' ? (
              <NumberField label="Distance" unit={units.toUpperCase()} value={draft.distance} onChange={(v) => set({ distance: v })} placeholder="7" onSubmit={start} />
            ) : null}
            {draft.mode === 'run_walk' ? (
              <>
                <NumberField label="Run" unit="min" value={draft.runMin} onChange={(v) => set({ runMin: v })} placeholder="3" onSubmit={start} />
                <NumberField label="Walk" unit="min" value={draft.walkMin} onChange={(v) => set({ walkMin: v })} placeholder="1" onSubmit={start} />
                <NumberField label="Repeats" value={draft.reps} onChange={(v) => set({ reps: v })} placeholder="8" decimal={false} onSubmit={start} />
              </>
            ) : null}
          </View>
        ) : null}

        {shown ? (
          <View style={{ marginTop: 20, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Label tone="ink3">Pace alert</Label>
              <Switch value={alertOn} onChange={setAlertOn} accessibilityLabel="Pace alert" />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Pace range ${rangeText(shown, units)} per ${units}. Tap to change`}
              onPress={() => setEditing((e) => !e)}
              style={{ marginTop: 8, minHeight: 56, justifyContent: 'center' }}
            >
              <Figure value={rangeText(shown, units)} unit={paceUnitLabel(units)} size="row" color={alertOn ? undefined : palette.ink3} editable />
            </Pressable>
            {editing ? (
              <View style={{ flexDirection: 'row', gap: 24, marginTop: 4, marginBottom: 8 }}>
                <View style={{ gap: 6 }}>
                  <Label tone="ink3">Fast end</Label>
                  <Stepper
                    value={0}
                    onChange={(v) => setRange(stepPace(shown, 0, v > 0 ? 5 : -5, units))}
                    step={1}
                    min={-1}
                    max={1}
                    decrementLabel="Faster by 5 seconds"
                    incrementLabel="Slower by 5 seconds"
                  />
                </View>
                <View style={{ gap: 6 }}>
                  <Label tone="ink3">Slow end</Label>
                  <Stepper
                    value={0}
                    onChange={(v) => setRange(stepPace(shown, 1, v > 0 ? 5 : -5, units))}
                    step={1}
                    min={-1}
                    max={1}
                    decrementLabel="Faster by 5 seconds"
                    incrementLabel="Slower by 5 seconds"
                  />
                </View>
              </View>
            ) : null}
            <Body size="secondary" tone="ink2" style={{ marginTop: 4 }}>
              Runr tells you when you drift outside it.
            </Body>
          </View>
        ) : (
          <View style={{ marginTop: 20, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a pace alert"
              onPress={() => {
                setRange(DEFAULT_PACE_RANGE)
                setAlertOn(true)
                setEditing(true)
              }}
              style={{ minHeight: 48, justifyContent: 'center' }}
            >
              <Label tone="ink2">Add a pace alert</Label>
            </Pressable>
          </View>
        )}
      </SheetBody>
    </Sheet>
  )
}
