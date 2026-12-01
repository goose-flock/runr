// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { Body, Cells, checkInOptions, ChevronRight, Label, Pill, Screen, Slab, useTheme, type FeelValue } from '@goose/ui-native'
import { useDb, useRepos } from '../../app/_db'
import type { Feel } from '../../data/repo/run'
import { deviceTzOffsetMin } from '../../lib/format'
import { restoreBackup, restoreSummary } from './backup'
import { pickFiles } from './files'
import { importFiles, importSummary } from './importFiles'
import { Field } from './Field'
import { parseManual, prefill, saveFigure, type ManualField } from './manual'

function ActionRow({ title, body, onPress, busy, open }: { title: string; body: string; onPress: () => void; busy?: boolean; open?: boolean }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: !!busy, expanded: open }}
      onPress={busy ? undefined : onPress}
      style={({ pressed }) => ({ minHeight: 76, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderTopWidth: 1, borderTopColor: palette.hair, backgroundColor: pressed ? palette.hair2 : 'transparent' })}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Body strong>{title}</Body>
        <Body size="secondary" tone="ink2">
          {body}
        </Body>
      </View>
      {busy ? <Label tone="ink3">Working</Label> : <ChevronRight size={16} color={palette.ink3} />}
    </Pressable>
  )
}

/** Add run: import a file, import a backup, or enter one by hand. */
export function AddRunScreen() {
  const repos = useRepos()
  const db = useDb()
  const tz = deviceTzOffsetMin()
  const [busy, setBusy] = useState<'file' | 'backup' | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [manual, setManual] = useState(false)
  const [units, setUnits] = useState<'km' | 'mi'>('km')
  const [form, setForm] = useState(() => ({ ...prefill(Date.now(), tz), distance: '', duration: '' }))
  const [feel, setFeel] = useState<Feel | null>(null)
  const [errors, setErrors] = useState<Partial<Record<ManualField, string>>>({})
  const [saving, setSaving] = useState(false)

  const settings = async () => repos.settings.all()

  const importRuns = async () => {
    setBusy('file')
    setLines([])
    try {
      const files = await pickFiles({ multiple: true })
      if (!files.length) return
      const s = await settings()
      const r = await importFiles(repos, files, { weightKg: s.weightKg, splitDistanceM: s.units === 'mi' ? 1609.344 : 1000 })
      const summary = importSummary(r)
      setLines([...(summary ? [summary] : []), ...r.errors])
    } catch {
      setLines(["The files couldn't be opened."])
    } finally {
      setBusy(null)
    }
  }

  const importBackup = async () => {
    setBusy('backup')
    setLines([])
    try {
      const files = await pickFiles({ multiple: false, type: ['application/json', 'text/plain', '*/*'] })
      if (!files.length) return
      const text = new TextDecoder('utf-8').decode(files[0].bytes)
      const r = await restoreBackup(db, text)
      setLines([r.ok ? restoreSummary(r) : r.error])
    } catch {
      setLines(["The file couldn't be opened."])
    } finally {
      setBusy(null)
    }
  }

  const openManual = async () => {
    if (!manual) setUnits((await settings()).units)
    setManual((m) => !m)
  }

  const save = async () => {
    if (saving) return
    const r = parseManual({ ...form, feel }, units, tz, Date.now())
    if (!r.ok) {
      setErrors(r.errors)
      return
    }
    setSaving(true)
    try {
      await repos.runs.createManual({ startedAt: r.value.startedAt, distanceM: r.value.distanceM, movingMs: r.value.movingMs, feel: r.value.feel })
      router.back()
    } catch {
      setErrors({ distance: "The run couldn't be saved." })
      setSaving(false)
    }
  }

  const set = (k: 'date' | 'time' | 'distance' | 'duration') => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  return (
    <Screen
      mode="theme"
      scroll
      footer={manual ? <Slab label="Adds it to your runs" figure={{ value: saveFigure(form.distance, units) }} onPress={() => void save()} /> : undefined}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 60, paddingTop: 12 }}>
        <Label tone="ink">Add a run</Label>
        <Pill label="Close" height={44} onPress={() => router.back()} />
      </View>

      <View style={{ marginTop: 12 }}>
        <ActionRow title="Import a file" body="GPX, TCX or FIT, from a watch or another app. Pick several at once." onPress={() => void importRuns()} busy={busy === 'file'} />
        <ActionRow title="Import a backup" body="A Runr backup file (.json) from You, Back up all runs." onPress={() => void importBackup()} busy={busy === 'backup'} />
        <ActionRow title="Enter by hand" body="Date, distance and time, for a run Runr did not record." onPress={() => void openManual()} open={manual} />
      </View>

      {lines.length > 0 ? (
        <View style={{ marginTop: 16, gap: 6 }} accessibilityLiveRegion="polite">
          {lines.map((l, i) => (
            <Body key={i} tone={i === 0 && !/couldn|Only|Not a|isn't|damaged|another version|no data/.test(l) ? 'ink' : 'ink2'}>
              {l}
            </Body>
          ))}
        </View>
      ) : null}

      {manual ? (
        <View style={{ marginTop: 20, gap: 16 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Field label="Date" value={form.date} onChange={set('date')} placeholder="2026-11-22" error={errors.date} keyboard="numbers-and-punctuation" flex={3} />
            <Field label="Start" value={form.time} onChange={set('time')} placeholder="07:30" error={errors.time} keyboard="numbers-and-punctuation" flex={2} />
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Field label={`Distance · ${units.toUpperCase()}`} value={form.distance} onChange={set('distance')} placeholder="5.0" error={errors.distance} keyboard="decimal-pad" />
            <Field label="Moving time" value={form.duration} onChange={set('duration')} placeholder="31:02" error={errors.duration} keyboard="numbers-and-punctuation" />
          </View>
          <View style={{ gap: 8 }}>
            <Label tone="ink3">How did that feel? (optional)</Label>
            <Cells options={checkInOptions} value={feel} onChange={(v: FeelValue) => setFeel((cur) => (cur === v ? null : v))} columns={4} height={48} accessibilityLabel="How did that feel?" />
          </View>
        </View>
      ) : null}
    </Screen>
  )
}
