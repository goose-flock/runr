// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Linking, Platform, Pressable, TextInput, View } from 'react-native'
import Constants from 'expo-constants'
import { router, useFocusEffect } from 'expo-router'
import { getIcon, isIconSwitchingSupported } from '@goose/app-icons'
import { Body, Cells, ChevronRight, FlockAbout, Label, Mark, Pill, Screen, Sheet, useTheme } from '@goose/ui-native'
import { fontFamily } from '@goose/tokens'
import { useDb, useRepos } from '../../app/_db'
import { DEFAULT_SETTINGS, type Settings } from '../../data/repo/settings'
import { nibblInstalled, reprInstalled } from '../../flock/installed'
import { usualPaceRange } from '../target/presets'
import { deviceTzOffsetMin } from '../../lib/format'
import { shareFile } from '../../lib/share'
import { card } from '../../run/card'
import { isSamsung, openBatterySettings } from '../../run/battery'
import { backupFileName, buildBackup } from '../add/backup'
import { confirmMatches, cueModeLabel, DELETE_PHRASE, deleteAllRuns, LICENCES, ON_OFF, onOff, parseWeight, PRIVACY_OPTIONS, UNIT_OPTIONS, weightHint } from './logic'
import { WordHeadline } from '../ready/parts'
import { iconLabel } from './iconSets'
import { LOOK_KEY, LOOK_OPTIONS, parseLook, type Look } from '../../theme/look'
import { applyLook } from '../../theme/applyLook'

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { palette } = useTheme()
  return (
    <View style={{ marginTop: 28, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 16 }}>
      <Label tone="ink3">{title}</Label>
      <View style={{ marginTop: 16, gap: 20 }}>{children}</View>
    </View>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <Label tone="ink2">{label}</Label>
      {children}
      {hint ? (
        <Body size="secondary" tone="ink3">
          {hint}
        </Body>
      ) : null}
    </View>
  )
}

/** A row that opens a screen or a sheet: label left, current value and a chevron right. */
function LinkRow({ label, value, hint, onPress }: { label: string; value?: string; hint?: string; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}${value ? `: ${value}` : ''}`} onPress={onPress} style={{ minHeight: 56, justifyContent: 'center', gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Body strong>{label}</Body>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {value ? <Body tone="ink2">{value}</Body> : null}
          <ChevronRight size={16} color={palette.ink3} />
        </View>
      </View>
      {hint ? (
        <Body size="secondary" tone="ink3">
          {hint}
        </Body>
      ) : null}
    </Pressable>
  )
}

const SAMSUNG_BATTERY = "Samsung can put Runr to sleep in the middle of a run. Set Runr's battery use to Unrestricted and add it to Never sleeping apps."
const OTHER_BATTERY = "Some phones put apps to sleep in the middle of a run. Set Runr's battery use to Unrestricted so a long run never stops."

/** You: the settings, shoes, import, backup, battery and About. */
export function YouScreen() {
  const repos = useRepos()
  const db = useDb()
  const { palette } = useTheme()
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS)
  const [weight, setWeight] = useState('')
  const [weightError, setWeightError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [battery, setBattery] = useState(false)
  const [licences, setLicences] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const [dev, setDev] = useState(false)
  const [cpuLock, setCpuLock] = useState(true)
  const [busy, setBusy] = useState<'backup' | 'delete' | null>(null)
  const [look, setLook] = useState<Look>('black')
  const [icon, setIconId] = useState<string>(() => getIcon())
  // Pace alerts need a pace to hold you to: the switch shows once your runs give a usual pace.
  const [hasPace, setHasPace] = useState(false)
  const hasRepr = reprInstalled()
  const hasNibbl = nibblInstalled()

  const load = useCallback(async () => {
    const all = await repos.settings.all()
    setS(all)
    setWeight(all.weightKg === null ? '' : String(all.weightKg))
    const rows = await repos.runs.list({ limit: 10 })
    setHasPace(usualPaceRange(rows.map((r) => r.avgPaceSecPerKm)) !== null)
  }, [repos])

  useFocusEffect(
    useCallback(() => {
      void load().catch(() => {})
      setIconId(getIcon())
    }, [load]),
  )
  useEffect(() => {
    void repos.local.get<unknown>(LOOK_KEY, null).then((v) => setLook(parseLook(v))).catch(() => {})
  }, [repos])
  const chooseLook = (v: Look) => {
    setLook(v)
    applyLook(v)
    void repos.local.set(LOOK_KEY, v).catch(() => {})
  }
  useEffect(() => {
    void repos.local
      .get<boolean>('dev.cpuWakeLock', true)
      .then(setCpuLock)
      .catch(() => {})
  }, [repos])

  const change = async <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setS((cur) => ({ ...cur, [key]: value }))
    await repos.settings.set(key, value)
  }

  const saveWeight = async () => {
    const r = parseWeight(weight)
    if (!r.ok) return setWeightError(r.error)
    setWeightError(null)
    await change('weightKg', r.kg)
    setWeight(r.kg === null ? '' : String(r.kg))
  }

  const backup = async () => {
    setBusy('backup')
    setMessage(null)
    try {
      const now = Date.now()
      const b = await buildBackup(db, now)
      await shareFile(backupFileName(now, deviceTzOffsetMin(now)), 'application/json', JSON.stringify(b))
    } catch {
      setMessage("The backup couldn't be shared.")
    } finally {
      setBusy(null)
    }
  }

  const doDelete = async () => {
    if (!confirmMatches(typed)) return
    setBusy('delete')
    try {
      await deleteAllRuns(db)
      setConfirming(false)
      setTyped('')
      setMessage('All runs deleted from this phone.')
    } catch {
      setMessage("The runs couldn't be deleted.")
    } finally {
      setBusy(null)
    }
  }

  const version = Constants.expoConfig?.version ?? '2.0.0'
  const android = Platform.OS === 'android'

  return (
    <Screen mode="theme" scroll style={{ paddingBottom: 72 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingTop: 16 }}>
        <Mark size={20} />
        <Label tone="ink" accessibilityRole="header">
          You
        </Label>
      </View>
      <WordHeadline text="Settings" />

      <Section title="Running">
        <Row label="Units">
          <Cells options={UNIT_OPTIONS} value={s.units} onChange={(v) => void change('units', v)} columns={2} height={48} accessibilityLabel="Units" />
        </Row>
        <Row label="Auto-pause" hint="Stops the clock when you stop, and starts it when you move.">
          <Cells options={ON_OFF} value={onOff(s.autoPause)} onChange={(v) => void change('autoPause', v === 'on')} columns={2} height={48} accessibilityLabel="Auto-pause" />
        </Row>
        <LinkRow label="Voice" value={cueModeLabel(s.cueMode)} hint="Choose what Runr says aloud." onPress={() => router.push('/voice')} />
        {hasPace ? (
          <Row label="Pace alerts" hint="Speaks when you drift outside the pace you set on a target.">
            <Cells options={ON_OFF} value={onOff(s.cuePaceAlerts)} onChange={(v) => void change('cuePaceAlerts', v === 'on')} columns={2} height={48} accessibilityLabel="Pace alerts" />
          </Row>
        ) : null}
        <Row label="Keep screen on while running" hint="Off is best: Runr records with the screen off and saves battery.">
          <Cells
            options={ON_OFF}
            value={onOff(s.keepScreenOn)}
            onChange={(v) => void change('keepScreenOn', v === 'on')}
            columns={2}
            height={48}
            accessibilityLabel="Keep the screen on while running"
          />
        </Row>
      </Section>

      <Section title="Appearance">
        <Row label="Look" hint="Black is true black. Paper is off-white. Like phone follows your phone's light or dark.">
          <Cells options={LOOK_OPTIONS} value={look} onChange={(v) => chooseLook(v as Look)} columns={3} height={48} accessibilityLabel="Look" />
        </Row>
        {isIconSwitchingSupported ? <LinkRow label="App icon" value={iconLabel(icon)} onPress={() => router.push('/app-icon' as never)} /> : null}
      </Section>

      <Section title="Privacy">
        <Body tone="ink2">Runr records on this phone and sends nothing over the internet.</Body>
        <Row label="Privacy zone" hint="Hides the start and end of every line you see or share.">
          <Cells
            options={PRIVACY_OPTIONS}
            value={String(s.privacyZoneM)}
            onChange={(v) => void change('privacyZoneM', v === '0' ? 0 : 200)}
            columns={2}
            height={48}
            accessibilityLabel="Privacy zone"
          />
        </Row>
        {hasRepr ? (
          <Row label="Send runs to Repr" hint="Repr is the Flock's training coach. Each finished run goes to it on this phone, with no account. Nothing goes over the internet.">
            <Cells options={ON_OFF} value={onOff(s.reportToRepr)} onChange={(v) => void change('reportToRepr', v === 'on')} columns={2} height={48} accessibilityLabel="Send runs to Repr" />
          </Row>
        ) : null}
        {hasNibbl ? (
          <Row
            label="Send runs to Nibbl"
            hint="Nibbl is the Flock's food app. Each finished run goes to it on this phone, so your food target can grow on training days. Nothing goes over the internet."
          >
            <Cells options={ON_OFF} value={onOff(s.reportToNibbl)} onChange={(v) => void change('reportToNibbl', v === 'on')} columns={2} height={48} accessibilityLabel="Send runs to Nibbl" />
          </Row>
        ) : null}
      </Section>

      <Section title="You">
        <Row label="Weight for calories · KG" hint={weightError ?? weightHint(s.weightKg)}>
          <TextInput
            value={weight}
            onChangeText={(t) => {
              setWeight(t)
              setWeightError(null)
            }}
            onBlur={() => void saveWeight()}
            onSubmitEditing={() => void saveWeight()}
            keyboardType="decimal-pad"
            placeholder="70"
            placeholderTextColor={palette.ink3}
            accessibilityLabel="Weight in kilograms"
            style={{ height: 48, borderWidth: 1, borderColor: weightError ? palette.warn : palette.hair, paddingHorizontal: 12, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17 }}
          />
        </Row>
        <LinkRow label="Shoes" hint="Distance on each pair." onPress={() => router.push('/shoes')} />
      </Section>

      <Section title="Your runs">
        <LinkRow label="Import" hint="GPX, TCX or FIT files, or a Runr backup." onPress={() => router.push('/runs/add')} />
        <Row label="Back up all runs" hint="One JSON file through the share sheet: runs, shoes and settings.">
          <Pill label={busy === 'backup' ? 'Preparing' : 'Back up all runs'} height={44} onPress={busy ? undefined : () => void backup()} style={{ alignSelf: 'flex-start' }} />
        </Row>
        <LinkRow label="Keep Runr awake" hint="So a long run never stops." onPress={() => setBattery(true)} />
        {confirming ? (
          <View style={{ gap: 12 }}>
            <Body size="secondary" tone="ink2">
              This erases every run from this phone. It cannot be undone. Shoes and settings stay. Type {DELETE_PHRASE} to confirm.
            </Body>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder={DELETE_PHRASE}
              placeholderTextColor={palette.ink3}
              accessibilityLabel="Type DELETE to confirm"
              style={{ height: 48, borderWidth: 1, borderColor: palette.hair, paddingHorizontal: 12, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17 }}
            />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Pill
                label="Cancel"
                height={44}
                onPress={() => {
                  setConfirming(false)
                  setTyped('')
                }}
              />
              <Pill
                label={busy === 'delete' ? 'Deleting' : 'Delete all runs'}
                height={44}
                inverted={confirmMatches(typed)}
                onPress={confirmMatches(typed) && !busy ? () => void doDelete() : undefined}
                style={confirmMatches(typed) ? undefined : { opacity: 0.4 }}
              />
            </View>
          </View>
        ) : (
          <Pill label="Delete all runs…" height={44} onPress={() => setConfirming(true)} style={{ alignSelf: 'flex-start' }} />
        )}
      </Section>

      <Section title="Credits">
        <LinkRow label="Licences" onPress={() => setLicences(true)} />
        {dev ? (
          <Row label="Developer · CPU wake lock" hint="Keeps the CPU awake between fixes with the screen off. On is the tested default; turn it off to compare battery in a long run.">
            <Cells
              options={ON_OFF}
              value={onOff(cpuLock)}
              onChange={(v) => {
                setCpuLock(v === 'on')
                void repos.local.set('dev.cpuWakeLock', v === 'on')
              }}
              columns={2}
              height={48}
              accessibilityLabel="CPU wake lock"
            />
          </Row>
        ) : null}
      </Section>

      {message ? (
        <Body size="secondary" tone="ink2" style={{ marginTop: 24 }} accessibilityLiveRegion="polite">
          {message}
        </Body>
      ) : null}

      {/* About is always the last section of You, the same block in every app. A long press on it toggles the developer rows. */}
      <Section title="About">
        <Pressable onLongPress={() => setDev((d) => !d)} delayLongPress={1200} accessible={false}>
          <FlockAbout app="runr" version={version} hasAccount={false} />
        </Pressable>
      </Section>

      <Sheet visible={battery} onClose={() => setBattery(false)}>
        <Label tone="ink">Keep Runr awake</Label>
        <Body tone="ink2" style={{ marginTop: 12 }}>
          {isSamsung() ? SAMSUNG_BATTERY : OTHER_BATTERY}
        </Body>
        {android ? (
          <>
            <Body size="secondary" tone="ink3" style={{ marginTop: 12 }}>
              {card.isIgnoringBatteryOptimizations() ? 'Right now Runr is allowed to run in the background.' : 'Right now the phone may put Runr to sleep. Open the settings and change it.'}
            </Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 20 }}>
              <Pill label="Open battery settings" height={44} inverted onPress={() => void openBatterySettings().catch(() => setMessage("The battery settings couldn't be opened."))} />
              <Pill label="Runr's app settings" height={44} onPress={() => void Linking.openSettings().catch(() => {})} />
            </View>
          </>
        ) : (
          <Body size="secondary" tone="ink3" style={{ marginTop: 12 }}>
            This is for the Android app.
          </Body>
        )}
        <View style={{ marginTop: 16, alignItems: 'flex-start' }}>
          <Pill label="Done" height={44} onPress={() => setBattery(false)} />
        </View>
      </Sheet>

      <Sheet visible={licences} onClose={() => setLicences(false)}>
        <Label tone="ink">Licences</Label>
        <View style={{ marginTop: 12 }}>
          {LICENCES.map((l) => (
            <View key={l.name} style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: palette.hair2 }}>
              <Body strong>{l.name}</Body>
              <Body size="secondary" tone="ink2">
                {l.licence}
              </Body>
            </View>
          ))}
        </View>
      </Sheet>
    </Screen>
  )
}
