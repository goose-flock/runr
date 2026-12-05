// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Running. Always black. One hero figure at 168 px chosen by the run, two small figures, one line of body copy, the pills
 * and a hold-to-pause slab. What is drawn is decided in view.ts; this file draws it and calls the controller.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, Pressable, View } from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { Body, Figure, Label, Pill, Screen, Slab, useTone } from '@goose/ui-native'
import { useRepos } from '@/app/_db'
import { deviceTzOffsetMin, type Units } from '../../lib/format'
import { controller, useRunClock } from '../../run/controller'
import { openLocationSettings } from '../../run/permissions'
import type { CueMode } from '../../run/cues'
import { Hairline, StatusLine } from '../ready/parts'
import { HoldPill, RepEggs } from './parts'
import { Progress } from './Progress'
import { runningView, SlabTouchGuard, type RunningPill, type RunningView, type SmallFigure } from './view'

const KEEP_AWAKE_TAG = 'runr-running'

export default function RunningScreen() {
  const repos = useRepos()
  const router = useRouter()
  const params = useLocalSearchParams<{ finish?: string }>()
  const snap = useRunClock()
  const [units, setUnits] = useState<Units>('km')
  const [cueMode, setCueMode] = useState<CueMode>('km')
  const [keepOn, setKeepOn] = useState(false)
  const [backHint, setBackHint] = useState(false)
  // One quiet line that answers a tap: "Hold to pause" after a short press on the bar, "Lap 2 marked" after Lap.
  const [note, setNote] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchAt = useRef(0)
  const leaving = useRef(false)
  const backTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let live = true
    void repos.settings.all().then((s) => {
      if (!live) return
      setUnits(s.units)
      setCueMode(s.cueMode)
      setKeepOn(s.keepScreenOn)
    })
    return () => {
      live = false
    }
  }, [repos])

  // Android back never ends a run: it says how to. Only while this screen is in front and a run is alive, so a Running screen that is still mounted
  // underneath (or a run that is over) can never swallow Back on another screen (Run detail's Back did nothing after a run).
  const active = snap.phase !== 'idle'
  useFocusEffect(
    useCallback(() => {
      if (!active) return
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setBackHint(true)
        if (backTimer.current) clearTimeout(backTimer.current)
        backTimer.current = setTimeout(() => setBackHint(false), 3500)
        return true
      })
      return () => sub.remove()
    }, [active]),
  )
  useEffect(
    () => () => {
      if (backTimer.current) clearTimeout(backTimer.current)
      if (noteTimer.current) clearTimeout(noteTimer.current)
    },
    [],
  )

  // "Keep screen on while running" (default off: the run records with the screen off).
  useEffect(() => {
    if (!keepOn || !active) return
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {})
    return () => void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {})
  }, [keepOn, active])

  const say = useCallback((text: string) => {
    setNote(text)
    if (noteTimer.current) clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setNote(null), 2500)
  }, [])

  const finish = useCallback(async () => {
    leaving.current = true
    const id = await controller.finish()
    router.replace(id ? `/finish/${id}` : '/')
  }, [router])

  // The run is over (discarded, finished elsewhere): home.
  useEffect(() => {
    if (snap.phase === 'idle' && !snap.error && !leaving.current) router.replace('/')
  }, [snap.phase, snap.error, router])

  // The shade card's Finish (a run the person paused, not an auto-paused one) opens runr here: finish and show Finish.
  const finishParam = params.finish === '1'
  const handled = useRef(false)
  useEffect(() => {
    if (!finishParam || handled.current) return
    if (snap.phase === 'paused') {
      handled.current = true
      void finish()
    }
  }, [finishParam, snap.phase, finish])

  const v = runningView({ snap, units, cueMode, tzOffsetMin: deviceTzOffsetMin(), backHint })
  const bodyText = note ?? v.body
  const bodyTone = note ? 'ink' : v.bodyTone
  const lapCount = snap.live?.lapCount ?? 0

  // The hold fires Pause at 600 ms and the same slab then becomes the one-tap Resume. The finger is still down: its release must not press the new slab.
  // The Slab is NOT keyed by action: unmounting the Pause slab while the finger is still on it left React Native's touch responder on a view that no longer exists,
  // and the next tap (Resume, or Finish above it) was swallowed (seen on a device: the first tap after a hold-pause did nothing). The same Slab instance
  // takes the release, and the guard drops the release of a touch that was down when the slab changed.
  const slabAction = v.slab?.action ?? null
  const [guard] = useState(() => new SlabTouchGuard())
  useEffect(() => {
    guard.slabChanged()
  }, [guard, slabAction])

  const onSlab = () => {
    if (!guard.allowPress()) return
    switch (v.slab?.action) {
      case 'pause':
        return void controller.pause()
      case 'resume':
        return void controller.resume()
      case 'location_settings':
        return void openLocationSettings()
      case 'restart_location':
        return void controller.restartLocation()
      case 'retry':
        return void controller.retryStart()
    }
  }

  const footer = v.slab ? (
    <View
      onTouchStart={() => {
        touchAt.current = Date.now()
        guard.touchStart()
      }}
      onTouchEnd={() => {
        // A short press on the Pause bar did nothing: say why, once, where the eye already is.
        if (v.slab?.action === 'pause' && Date.now() - touchAt.current < (v.slab.holdMs ?? 600)) say('Keep holding to pause.')
        setTimeout(() => guard.touchEnded(), 0)
      }}
      onTouchCancel={() => setTimeout(() => guard.touchEnded(), 0)}
    >
      <Slab
        label={v.slab.label}
        figure={{ value: v.slab.figure }}
        holdMs={v.slab.holdMs}
        accessibilityLabel={v.slab.action === 'pause' ? 'Pause the run. Double tap to pause; sighted users hold the bar.' : undefined}
        onPress={onSlab}
      />
    </View>
  ) : (
    <View style={{ height: 0 }} />
  )

  return (
    <Screen mode="black" scroll={false} footer={footer}>
      <View style={{ flex: 1 }}>
        <View style={{ paddingTop: 12 }}>
          <StatusLine dot={v.status.dot} label={v.status.label} tone={v.status.tone} right={v.gpsText} />
        </View>
        <Hero v={v} />
        <SmallFigures figs={v.small} onPromote={(h) => void controller.promoteHero(h)} />
        <View style={{ flex: 1 }} />
        {bodyText ? (
          <Body tone={bodyTone} style={{ marginBottom: 16 }} accessibilityLiveRegion="polite">
            {bodyText}
          </Body>
        ) : null}
        {v.pills.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingBottom: 16 }}>
            {v.pills.map((p) => (
              <PillFor
                key={p}
                pill={p}
                finishing={finishing}
                lapCount={lapCount}
                onFinish={() => {
                  setFinishing(true)
                  void finish().finally(() => setFinishing(false))
                }}
                onLap={(n) => say(`Lap ${n} marked.`)}
              />
            ))}
          </View>
        ) : null}
      </View>
    </Screen>
  )
}

function PillFor({ pill, finishing, lapCount, onFinish, onLap }: { pill: RunningPill; finishing: boolean; lapCount: number; onFinish: () => void; onLap: (n: number) => void }) {
  switch (pill) {
    case 'lap':
      return (
        <Pill
          label={lapCount > 0 ? `Lap · ${lapCount}` : 'Lap'}
          accessibilityLabel="Mark a lap"
          onPress={() => {
            void controller.lap()
            onLap(lapCount + 1)
          }}
        />
      )
    case 'skip':
      return <Pill label="Skip rep" onPress={() => void controller.skipRep()} />
    case 'mute':
      return <Pill label="Voice on" accessibilityLabel="Voice is on. Tap to mute" onPress={() => controller.mute(true)} />
    case 'unmute':
      return <Pill label="Voice muted" accessibilityLabel="Voice is muted. Tap to turn it on" onPress={() => controller.mute(false)} />
    case 'finish':
      return <Pill label={finishing ? 'Finishing…' : 'Finish run'} onPress={finishing ? undefined : onFinish} />
    case 'pause':
      return <Pill label="Pause" onPress={() => void controller.pause()} />
    case 'hold_pause':
      return <HoldPill label="Hold to pause" onFire={() => void controller.pause()} />
  }
}

function Hero({ v }: { v: RunningView }) {
  const tone = useTone()
  return (
    <View style={{ marginTop: 48 }}>
      <Label tone="ink3">{v.heroLabel}</Label>
      <View style={{ marginTop: 16 }}>
        <Figure value={v.heroValue} unit={v.heroUnit} size="clock" fit steps={[168, 136, 104]} color={tone(v.heroTone)} />
      </View>
      {v.progress ? (
        <View style={{ marginTop: 20 }}>
          <Progress p={v.progress} />
        </View>
      ) : v.headline ? (
        <View style={{ marginTop: 20 }}>
          <Hairline />
          <View style={{ marginTop: 24 }}>
            <Figure value={v.headline} size="row" fit steps={[44, 36, 30]} />
          </View>
        </View>
      ) : null}
      {v.eggs ? <RepEggs eggs={v.eggs} /> : null}
    </View>
  )
}

function SmallFigures({ figs, onPromote }: { figs: SmallFigure[]; onPromote: (h: NonNullable<SmallFigure['promote']>) => void }) {
  const tone = useTone()
  return (
    <View style={{ flexDirection: 'row', marginTop: 32, gap: 24 }}>
      {figs.map((f) => {
        const inner = (
          <>
            <Label tone="ink3">{f.label}</Label>
            <View style={{ marginTop: 12 }}>
              {f.hint ? (
                <Body tone="ink3" style={{ minHeight: 44, textAlignVertical: 'bottom' }}>
                  {f.hint}
                </Body>
              ) : (
                <Figure value={f.value} unit={f.unit} size="row" color={tone(f.tone)} />
              )}
            </View>
          </>
        )
        const promote = f.promote
        return promote ? (
          <Pressable key={f.label} accessibilityRole="button" accessibilityLabel={`Make ${f.label.toLowerCase()} the big figure`} onPress={() => onPromote(promote)} style={{ flex: 1, minHeight: 64 }}>
            {inner}
          </Pressable>
        ) : (
          <View key={f.label} style={{ flex: 1, minHeight: 64 }}>
            {inner}
          </View>
        )
      })}
    </View>
  )
}
