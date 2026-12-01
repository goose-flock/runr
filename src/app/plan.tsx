// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { Body, Label, Pill, Screen } from '@goose/ui-native'
import { useRepos } from '@/app/_db'
import { acceptPlan, readPlan } from '@/flock/inbox'
import { planPreview } from '@/flock/planPreview'
import { deviceTzOffsetMin, type Units } from '@/lib/format'
import { WordHeadline } from '../features/ready/parts'

/**
 * `runr://start?e=<base64url JSON>` (Repr's "Start in runr") lands here through +native-intent.ts as `/plan?e=...`. There is no sender to
 * check, so the screen reads the link, shows the plan (day, distance or time, Repr's reason) and asks first: nothing is stored until the
 * person taps "Use this plan". "Not now" goes back without writing. A link that does not hold a good plan says so in one line and goes home
 * too: nothing is stored, nothing is shown from it.
 */
export default function PlanScreen() {
  const { e } = useLocalSearchParams<{ e?: string | string[] }>()
  const repos = useRepos()
  const payload = (Array.isArray(e) ? e[0] : e) ?? null
  const [units, setUnits] = useState<Units>('km')
  const [refused, setRefused] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    let live = true
    void repos.settings.get('units').then((u) => live && setUnits(u))
    return () => {
      live = false
    }
  }, [repos])

  const [openedAt] = useState(() => Date.now())
  const read = useMemo(() => readPlan(payload, openedAt, deviceTzOffsetMin(openedAt)), [payload, openedAt])
  const problem = refused ?? (read.ok ? null : (read.errors[0] ?? "The plan couldn't be read"))

  const notNow = () => (router.canGoBack() ? router.back() : router.replace('/'))
  const use = () => {
    if (adding) return
    setAdding(true)
    const now = Date.now()
    void acceptPlan(repos, payload, now, deviceTzOffsetMin(now)).then(
      (r) => {
        if (r.ok) router.replace('/')
        else {
          setAdding(false)
          setRefused(r.errors[0] ?? "The plan couldn't be stored")
        }
      },
      () => {
        setAdding(false)
        setRefused("The plan couldn't be stored")
      },
    )
  }

  if (problem || !read.ok) {
    return (
      <Screen mode="theme" scroll={false}>
        <View style={{ paddingTop: 48, gap: 12, alignItems: 'flex-start' }}>
          <Label tone="ink3">From Repr</Label>
          <WordHeadline text="No plan" />
          <Body tone="ink2">{`That link didn't bring a plan to Runr. ${problem}.`}</Body>
          <Pill label="Back to Runr" height={44} inverted onPress={() => router.replace('/')} style={{ marginTop: 8 }} />
        </View>
      </Screen>
    )
  }
  const preview = planPreview(read.event, units)
  return (
    <Screen mode="theme" scroll={false}>
      <View style={{ paddingTop: 48, gap: 12, alignItems: 'flex-start' }}>
        <Label tone="ink3">{`From Repr · ${preview.day}`}</Label>
        <WordHeadline text="Use this plan?" />
        <Body tone="ink2">{preview.title}</Body>
        {preview.reason ? <Body tone="flock">{preview.reason}</Body> : null}
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 8 }}>
          <Pill label={adding ? 'Adding...' : 'Use this plan'} height={44} inverted onPress={use} />
          <Pill label="Not now" height={44} onPress={notNow} />
        </View>
      </View>
    </Screen>
  )
}
