// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Home, B "The Week". Everything decided in homeLogic.ts and loadGuard.ts; this file
 * loads what they need, draws it, and starts the run. The pills and the slab stay put in the footer, the content scrolls.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, AppState, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Body, Figure, Label, Pill, Screen, Slab, useTheme } from '@goose/ui-native'
import type { RunPlan } from '@goose/flock-events'
import { useRepos } from '@/app/_db'
import type { RunLoad } from '../../engine/readiness'
import { weekTotals } from '../../engine/readiness'
import { INITIAL_LOCK, type LockState } from '../../engine/lock'
import { clearPendingPlan, planForToday, usePendingPlan } from '../../flock/inbox'
import { deviceTzOffsetMin, fmtDay, fmtDistance, unitsLabel, type Units } from '../../lib/format'
import { setAttached, useAttached } from '../../run/attached'
import { card } from '../../run/card'
import { controller, useRun } from '../../run/controller'
import { openBatterySettings, isSamsung } from '../../run/battery'
import { watchFixes } from '../../run/gpsWatch'
import { locationAccess, notificationsAllowed, openAppSettings, openLocationSettings, requestLocation, requestNotifications, type LocationAccess } from '../../run/permissions'
import { setDiscarded, useDiscarded } from '../finish/discarded'
import { ResumeBlock, type ResumeInfo } from '../resume/ResumeBlock'
import { TargetSheet } from '../target/TargetSheet'
import { weekModel, type WeekModel } from '../week/model'
import { WeekEggs } from '../week/WeekEggs'
import { advanceHomeLock, gpsLine, homePills, homeSlab, homeState, INITIAL_HOME_LOCK, planBlock, programDayFor, type HomeKind, type PlanBlock } from './homeLogic'
import { loadGuard, type LoadLine } from './loadGuard'
import { FactRow, Hairline, HeaderRow, StatusLine, WarnPill, WordFigure } from './parts'
import { ensureRunPermissions } from './startFlow'
import { reprInstalled } from '../../flock/installed'

const DAY = 86_400_000

interface HomeData {
  loaded: boolean
  units: Units
  loads: RunLoad[]
  hasRuns: boolean
  welcomeSeen: boolean
  batteryDue: boolean
  notifAsked: boolean
}

const EMPTY: HomeData = { loaded: false, units: 'km', loads: [], hasRuns: false, welcomeSeen: false, batteryDue: false, notifAsked: false }

export default function HomeScreen() {
  const repos = useRepos()
  const router = useRouter()
  const attached = useAttached()
  const run = useRun()
  const pending = usePendingPlan()
  const discarded = useDiscarded()
  const [data, setData] = useState<HomeData>(EMPTY)
  const [access, setAccess] = useState<LocationAccess>('undetermined')
  const [notifOn, setNotifOn] = useState(true)
  const [targetOpen, setTargetOpen] = useState(false)
  const [resumeInfo, setResumeInfo] = useState<ResumeInfo | null>(null)
  const [lock, setLock] = useState<{ ready: boolean; accuracyM: number | null }>({ ready: false, accuracyM: null })
  const [now, setNow] = useState(() => Date.now())
  const tz = deviceTzOffsetMin(now)

  // A run that is alive (the app was only rebuilt, or the card was tapped) goes straight to Running.
  useEffect(() => {
    if (attached?.kind === 'live') setAttached({ kind: 'none' })
    if (run.phase !== 'idle') router.replace('/run')
  }, [run.phase, attached, router])

  const reload = useCallback(async () => {
    const t = Date.now()
    setNow(t)
    const [units, loads, totals, welcomeSeen, batteryDue, notifAsked, acc, notif] = await Promise.all([
      repos.settings.get('units'),
      repos.runs.loads(t - 42 * DAY),
      repos.runs.totals(),
      repos.local.get<boolean>('ui.welcomeSeen', false),
      repos.local.get<boolean>('ui.batteryCardDue', false),
      repos.local.get<boolean>('ui.notifAsked', false),
      locationAccess(),
      notificationsAllowed(),
    ])
    setData({ loaded: true, units, loads, hasRuns: totals.runs > 0, welcomeSeen, batteryDue, notifAsked })
    setAccess(acc)
    setNotifOn(notif)
  }, [repos])

  useFocusEffect(
    useCallback(() => {
      void reload()
      const sub = AppState.addEventListener('change', (s) => s === 'active' && void reload())
      return () => sub.remove()
    }, [reload]),
  )

  // The interrupted run: load the checkpoint for the line so far.
  const interrupted = attached?.kind === 'interrupted' ? attached : null
  useEffect(() => {
    if (!interrupted) return
    let live = true
    void repos.recording.load().then((r) => {
      if (live && r) setResumeInfo({ distanceM: r.state.distanceM, movingMs: interrupted.movingMs, savedAt: interrupted.savedAt, track: r.state.track })
    })
    return () => {
      live = false
    }
  }, [repos, interrupted])

  const kind: HomeKind = homeState({ interrupted: !!interrupted, access, hasRuns: data.hasRuns, welcomeSeen: data.welcomeSeen })

  // Home's own GPS watch: only while home is in front and the permission is already there.
  const lockRef = useRef<LockState>(INITIAL_HOME_LOCK)
  useFocusEffect(
    useCallback(() => {
      if (access !== 'granted' || kind !== 'week') return
      let stop: (() => void) | null = null
      let cancelled = false
      lockRef.current = INITIAL_LOCK
      void watchFixes((fix) => {
        const r = advanceHomeLock(lockRef.current, fix)
        lockRef.current = r.state
        setLock((prev) => (prev.ready === r.ready && prev.accuracyM === r.accuracyM ? prev : { ready: r.ready || prev.ready, accuracyM: r.accuracyM }))
      }).then((s) => {
        if (cancelled) s()
        else stop = s
      })
      return () => {
        cancelled = true
        stop?.()
      }
    }, [access, kind]),
  )

  // ── what to show ──
  const todayPlan = useMemo(() => planForToday(pending, now, tz), [pending, now, tz])
  const block: PlanBlock = useMemo(() => planBlock(pending, todayPlan, now, tz, data.units), [pending, todayPlan, now, tz, data.units])
  const week: WeekModel | null = useMemo(() => weekModel(data.loads, pending, now, tz, data.units), [data.loads, pending, now, tz, data.units])
  const guard: LoadLine | null = useMemo(
    () => (kind === 'week' ? loadGuard(data.loads, now, tz, block.kind === 'today' ? block.plan : null, { units: data.units, plannedTotalM: week?.plannedTotalM ?? null }) : null),
    [kind, data.loads, now, tz, block, data.units, week],
  )
  const soFarM = week?.soFarM ?? weekTotals(data.loads, now, tz).distanceM

  // ── actions ──
  const begin = useCallback(
    async (plan: RunPlan | null, programDayId?: string) => {
      const out = await ensureRunPermissions({ locationAccess, requestLocation, notificationsAllowed, requestNotifications, local: repos.local })
      if (!out.ok) {
        setAccess(out.access)
        return
      }
      await controller.start({ plan, programDayId })
      router.push('/run')
    },
    [repos, router],
  )

  const startToday = () => begin(block.kind === 'today' ? block.plan : null, block.kind === 'today' ? block.programDayId : undefined)
  const startAlternative = (plan: RunPlan) => begin(plan, block.kind === 'today' ? block.programDayId : undefined)
  const startTarget = (plan: RunPlan) => {
    setTargetOpen(false)
    void begin(plan, plan.ref && pending?.event.ref === plan.ref ? programDayFor(pending.event) : undefined)
  }
  const startTimed = async () => {
    await controller.startTimed({ plan: null })
    router.push('/run')
  }

  const slabInfo = homeSlab(kind, access, block, resumeInfo ? `${fmtDistance(resumeInfo.distanceM, data.units)} ${unitsLabel(data.units)}` : undefined)
  const onSlab = async () => {
    switch (slabInfo.action) {
      case 'start':
        return startToday()
      case 'allow_location': {
        const a = await requestLocation()
        setAccess(a)
        return
      }
      case 'open_app_settings':
        return openAppSettings()
      case 'turn_on_location':
        await openLocationSettings()
        return
      case 'resume':
        setAttached({ kind: 'none' })
        await controller.resumeInterrupted()
        router.push('/run')
    }
  }

  const saveInterrupted = async () => {
    const id = await controller.saveInterrupted()
    setAttached({ kind: 'none' })
    router.replace(id ? `/finish/${id}` : '/')
  }
  const discardInterrupted = () =>
    Alert.alert('Discard this run?', 'The run is thrown away. This cannot be undone.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          void controller.discard().then(() => setAttached({ kind: 'none' }))
        },
      },
    ])

  const pills = homePills(kind, guard?.kind === 'guard' && !!guard.alternative)
  const gps = gpsLine(kind, lock.ready, lock.accuracyM)
  const showBattery = isSamsung() && !card.isIgnoringBatteryOptimizations() && (kind === 'first' || (kind === 'week' && data.batteryDue))

  const footer = (
    <View>
      {pills.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 20, paddingBottom: 16 }}>
          {pills.map((p) =>
            p === 'target' ? (
              <Pill key={p} label="Set a target" onPress={() => setTargetOpen(true)} />
            ) : p === 'alternative' && guard?.kind === 'guard' && guard.alternative ? (
              <Pill key={p} label={guard.alternative.label} onPress={() => void startAlternative(guard.alternative!.plan)} />
            ) : p === 'time_only' ? (
              <Pill key={p} label="Time only, no distance" onPress={() => void startTimed()} />
            ) : p === 'save' ? (
              <Pill key={p} label="Save what's there" onPress={() => void saveInterrupted()} />
            ) : p === 'discard' ? (
              <WarnPill key={p} label="Discard…" onPress={discardInterrupted} />
            ) : null,
          )}
        </View>
      ) : null}
      <Slab
        label={slabInfo.label}
        figure={{ value: slabInfo.figure }}
        onPress={() => void onSlab()}
        inset={false}
        undo={
          discarded && kind === 'week'
            ? {
                label: 'Run discarded',
                token: discarded.token,
                onUndo: () => {
                  void repos.runs.restore(discarded.id).then(async (ok) => {
                    if (ok) {
                      await repos.runs.setReportState(discarded.id, discarded.reportState)
                      await repos.runs.setNibblState(discarded.id, discarded.nibblState)
                    }
                    setDiscarded(null)
                    void reload()
                  })
                },
                onExpire: () => setDiscarded(null),
              }
            : undefined
        }
      />
    </View>
  )

  return (
    <Screen mode="theme" scroll footer={footer}>
      <View style={{ paddingTop: 12 }}>
        <HeaderRow title={fmtDay(now, tz)} />
        {gps ? (
          <View style={{ marginTop: 12 }}>
            <StatusLine dot={gps.dot} label={gps.label} tone={gps.dot === 'red' ? 'warn' : 'ink3'} />
          </View>
        ) : null}
      </View>
      {kind === 'resume' && interrupted && resumeInfo ? <ResumeBlock info={resumeInfo} now={now} units={data.units} tzOffsetMin={tz} /> : null}
      {kind === 'permission' ? <PermissionBlock blocked={access === 'blocked'} /> : null}
      {kind === 'phone_off' ? <PhoneOffBlock /> : null}
      {kind === 'first' ? <FirstBlock samsung={showBattery} /> : null}
      {kind === 'week' ? (
        <WeekBlock
          block={block}
          week={week}
          guard={guard}
          soFarM={soFarM}
          units={data.units}
          notifLine={access === 'granted' && !notifOn && data.notifAsked}
          battery={showBattery}
          onBatteryDone={() => {
            void repos.local.set('ui.batteryCardDue', false)
            void repos.local.set('ui.batteryCardSeen', true)
            void reload()
          }}
        />
      ) : null}
      <TargetSheet visible={targetOpen} onClose={() => setTargetOpen(false)} today={block.kind === 'today' ? pending : null} units={data.units} onStart={startTarget} />
    </Screen>
  )
}

// ── blocks ─────────────────────────────────────────────────────────────────────────────────────────────

/** "Not this one": drops the waiting plan from Repr. Repr can send it again. */
function DismissPlan() {
  return (
    <View style={{ alignItems: 'flex-start', marginTop: 16 }}>
      <Pill label="Not this one" height={44} onPress={() => void clearPendingPlan()} />
    </View>
  )
}

function PlanView({ block }: { block: PlanBlock }) {
  if (block.kind === 'today') {
    return (
      <View style={{ marginTop: 48 }}>
        <Label tone="ink3">Today · from Repr</Label>
        <View style={{ marginTop: 12 }}>
          <WordFigure text={block.title} />
        </View>
        {block.reason ? (
          <Body tone="flock" style={{ marginTop: 20 }}>
            {block.reason}
          </Body>
        ) : null}
        <DismissPlan />
      </View>
    )
  }
  if (block.kind === 'next') {
    return (
      <View style={{ marginTop: 48 }}>
        <Label tone="ink3">{block.label}</Label>
        <View style={{ marginTop: 12 }}>
          <WordFigure text={block.title} size="row" />
        </View>
        {block.reason ? (
          <Body tone="flock" style={{ marginTop: 16 }}>
            {block.reason}
          </Body>
        ) : null}
        <DismissPlan />
      </View>
    )
  }
  return (
    <View style={{ marginTop: 48 }}>
      <Label tone="ink3">Today</Label>
      <View style={{ marginTop: 12 }}>
        <WordFigure text="Nothing planned." />
      </View>
      <Body tone="ink2" style={{ marginTop: 20 }}>
        {reprInstalled() ? 'Run when you like. Repr, the Flock’s training coach, puts your running days here with the reason for each.' : 'Run when you like.'}
      </Body>
    </View>
  )
}

function WeekBlock({ block, week, guard, soFarM, units, notifLine, battery, onBatteryDone }: { block: PlanBlock; week: WeekModel | null; guard: LoadLine | null; soFarM: number; units: Units; notifLine: boolean; battery: boolean; onBatteryDone: () => void }) {
  const { palette } = useTheme()
  const u = unitsLabel(units)
  const guarded = guard?.kind === 'guard'
  return (
    <View>
      <PlanView block={block} />
      {guarded ? (
        <GuardBlock line={guard} units={units} />
      ) : (
        <View>
          {week ? (
            <View style={{ marginTop: 32 }}>
              <WeekEggs days={week.days} />
            </View>
          ) : null}
          <View style={{ marginTop: week ? 0 : 32 }}>
            <Hairline />
          </View>
          <View style={{ marginTop: 20 }}>
            <Label tone="ink3">This week so far</Label>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 8 }}>
              <Figure value={soFarKm(soFarM, units)} unit={u} size="row" />
              {week?.plannedTotalM != null ? (
                <Body size="secondary" tone="ink2" style={{ paddingBottom: 6 }}>
                  of {soFarKm(week.plannedTotalM, units)} planned
                </Body>
              ) : null}
            </View>
          </View>
          {guard ? (
            <View style={{ marginTop: 24 }}>
              <Hairline />
              <View style={{ marginTop: 20 }}>
                <Label tone="ink3">{guard.kind === 'track' ? 'On track' : guard.kind === 'bigger' ? 'A bigger week' : 'Your usual'}</Label>
                <Body tone="ink2" style={{ marginTop: 8 }}>
                  {guard.sentence}
                </Body>
              </View>
            </View>
          ) : null}
        </View>
      )}
      {notifLine ? (
        <Body size="secondary" tone="ink3" style={{ marginTop: 24 }}>
          {"The run card can't show on the lock screen. The run still records."}
        </Body>
      ) : null}
      {battery ? <BatteryRow onDone={onBatteryDone} /> : null}
      <View style={{ height: 24, backgroundColor: palette.ground }} />
    </View>
  )
}

/** "13.6": one decimal in the runner's unit. */
function soFarKm(m: number, units: Units): string {
  const v = units === 'mi' ? m / 1609.344 : m / 1000
  return v.toFixed(1)
}

function GuardBlock({ line, units }: { line: Extract<LoadLine, { kind: 'guard' }>; units: Units }) {
  const u = unitsLabel(units)
  return (
    <View style={{ marginTop: 32 }}>
      <Hairline />
      <View style={{ marginTop: 20 }}>
        <Label tone="ink3">Last 7 days</Label>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 8, gap: 16 }}>
          <Figure value={soFarKm(line.weekM, units)} unit={u} size="current" fit steps={[104, 88, 72]} style={{ flexShrink: 1 }} />
          <View style={{ paddingBottom: 12, alignItems: 'flex-start' }}>
            <Figure value={`+${line.pct}`} unit="%" size="row" />
            <Label tone="ink3" style={{ marginTop: 6 }}>
              {`On your usual ${Math.round(line.usualM / (units === 'mi' ? 1609.344 : 1000))} ${u}`}
            </Label>
          </View>
        </View>
        <Body tone="ink" style={{ marginTop: 20 }}>
          {line.sentence}
        </Body>
      </View>
      <View style={{ marginTop: 24 }}>
        <Hairline />
      </View>
    </View>
  )
}

function FirstBlock({ samsung }: { samsung: boolean }) {
  return (
    <View>
      <View style={{ marginTop: 48 }}>
        <Label tone="ink3">Welcome</Label>
      </View>
      <View style={{ marginTop: 16 }}>
        <WordFigure text="Your first run" />
      </View>
      <Body tone="ink2" style={{ marginTop: 24 }}>
        Tap Start and pocket the phone. Runr records with the screen off and says each kilometre out loud.
      </Body>
      <View style={{ marginTop: 32 }}>
        <FactRow label="Location" value="Asked at your first Start" />
        <FactRow label="Network" value="None. Nothing leaves your phone." />
        <FactRow label="Account" value="None." />
        {samsung ? <BatteryRow first /> : null}
      </View>
    </View>
  )
}

function BatteryRow({ first, onDone }: { first?: boolean; onDone?: () => void }) {
  const { palette } = useTheme()
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: palette.hair2, paddingVertical: 16, gap: 12, marginTop: first ? 0 : 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <View style={{ flex: 1 }}>
          <Label tone="ink3">Battery · this Samsung</Label>
          <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>
            {first ? 'Allow unrestricted battery use for Runr, so a long run never stops.' : "Samsung can put Runr to sleep in the middle of a run. Set Runr's battery use to Unrestricted and add it to Never sleeping apps."}
          </Body>
        </View>
        <Pill label="Open settings" height={44} onPress={() => void openBatterySettings()} />
      </View>
      {onDone ? (
        <View style={{ alignItems: 'flex-start' }}>
          <Pill label="Done" height={44} onPress={onDone} />
        </View>
      ) : null}
    </View>
  )
}

function PermissionBlock({ blocked }: { blocked: boolean }) {
  return (
    <View>
      <View style={{ marginTop: 48 }}>
        <Label tone="ink3">Permission needed</Label>
      </View>
      <View style={{ marginTop: 16 }}>
        <WordFigure text="Location is off." />
      </View>
      <Body tone="ink2" style={{ marginTop: 24 }}>
        {`Runr isn't allowed to use location, so it can't measure a run. ${blocked ? "Allow it in Runr's settings." : 'Allow it to record a run.'} Nothing leaves your phone.`}
      </Body>
      <View style={{ marginTop: 32 }}>
        <FactRow label="Choose" value="While using the app" />
        <FactRow label="Screen off" value="Still records" />
        <Hairline />
      </View>
    </View>
  )
}

function PhoneOffBlock() {
  return (
    <View>
      <View style={{ marginTop: 48 }}>
        <Label tone="ink3">Phone setting</Label>
      </View>
      <View style={{ marginTop: 16 }}>
        <WordFigure text="Location is off." />
      </View>
      <Body tone="ink2" style={{ marginTop: 24 }}>
        {"The phone's location switch is off. Turn it on to measure a run. Nothing leaves your phone."}
      </Body>
      <View style={{ marginTop: 32 }}>
        <FactRow label="Permission" value="Already allowed" />
        <FactRow label="Screen off" value="Still records" />
        <Hairline />
      </View>
    </View>
  )
}

