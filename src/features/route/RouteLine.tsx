// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useMemo, useState } from 'react'
import { View, type LayoutChangeEvent } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { Body, Egg, useTheme } from '@goose/ui-native'
import type { Gap, TrackPoint } from '../../engine/types'
import { useRepos } from '../../app/_db'
import { routeCache } from './cache'
import { cutEnds, lineHidden, PRIVACY_ZONE_M } from './privacy'
import { MAX_POINTS, MAX_POINTS_THUMB, routeGeometry, routePaths } from './project'

export { clearRouteCache } from './cache'

/**
 * The run as one plain line, no map, no tiles. Pass `runId` (decoded with `runs.track(id)`)
 * or an already decoded `track`. The privacy zone applies unless `privacy` is false; it defaults to the `privacyZoneM`
 * setting. A run under 1 km draws no line with the zone on ("Line hidden: shorter than 1 km").
 */
export interface RouteLineProps {
  runId?: string
  track?: TrackPoint[]
  height: number
  /** 'thumb' (96 x 64 list thumbnail, line only) or 'full' (with start and end eggs). */
  variant?: 'full' | 'thumb'
  /** 'done' draws a filled egg at the end; 'now' a ringed one (the Resume screen). */
  end?: 'done' | 'now'
  privacy?: boolean
  /** `summary.quality.gaps`, so a stretch GPS filled in is dotted. Looked up from the run when `runId` is given and this is not. */
  gaps?: Gap[]
}

const THUMB_W = 64
const EGG = 22

interface Loaded {
  track: TrackPoint[]
  gaps: Gap[]
  cutM: number
}

export function RouteLine({ runId, track: trackProp, height, variant = 'full', end = 'done', privacy, gaps: gapsProp }: RouteLineProps) {
  const repos = useRepos()
  const { palette, accentText } = useTheme()
  const thumb = variant === 'thumb'
  const [width, setWidth] = useState(thumb ? THUMB_W : 0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const zone = privacy === false ? 0 : privacy === true ? PRIVACY_ZONE_M : await repos.settings.get('privacyZoneM')
        const track = trackProp ?? (runId ? await repos.runs.track(runId) : [])
        const gaps = gapsProp ?? (runId && !thumb ? ((await repos.runs.get(runId))?.summary.quality.gaps ?? []) : [])
        if (live) setLoaded({ track, gaps, cutM: zone })
      } catch {
        if (live) setLoaded({ track: [], gaps: [], cutM: 0 })
      }
    })()
    return () => {
      live = false
    }
  }, [repos, runId, trackProp, gapsProp, privacy, thumb])

  const w = thumb ? THUMB_W : width
  const drawn = useMemo(() => {
    if (!loaded || w <= 0) return null
    const key = `${runId ?? ''}|${loaded.cutM}|${w}x${height}|${variant}`
    const hit = runId ? routeCache.get(key) : undefined
    if (hit) return hit
    const total = loaded.track.length ? loaded.track[loaded.track.length - 1].distanceM : 0
    const hidden = lineHidden(total, loaded.cutM)
    const cut = hidden ? [] : cutEnds(loaded.track, loaded.cutM)
    const geo = routeGeometry(cut, { width: w, height, pad: thumb ? 4 : 16, maxPoints: thumb ? MAX_POINTS_THUMB : MAX_POINTS, gaps: thumb ? [] : loaded.gaps })
    const out = { geo, hidden }
    if (runId) routeCache.set(key, out)
    return out
  }, [loaded, w, height, thumb, variant, runId])

  const onLayout = (e: LayoutChangeEvent) => {
    if (!thumb) setWidth(Math.round(e.nativeEvent.layout.width))
  }
  const box = { height, width: thumb ? THUMB_W : ('100%' as const) }
  if (!drawn) return <View style={box} onLayout={onLayout} />

  if (drawn.hidden) {
    return thumb ? (
      <View style={box} />
    ) : (
      // No box for nothing: one quiet line in its place, so the screen below it is not pushed off the page by an empty frame.
      <View onLayout={onLayout} style={{ paddingVertical: 4 }}>
        <Body tone="ink3" size="secondary">
          Line hidden: shorter than 1 km
        </Body>
      </View>
    )
  }
  if (!drawn.geo.points.length) return <View style={box} onLayout={onLayout} />

  const { solid, dotted, faint } = routePaths(drawn.geo)
  const stroke = thumb ? 1.5 : 2
  return (
    <View style={box} onLayout={onLayout} accessible accessibilityLabel="The route of this run, a plain line" importantForAccessibility="yes">
      <Svg width={w} height={height}>
        {faint ? <Path d={faint} stroke={accentText} strokeOpacity={0.35} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray="1 5" /> : null}
        {solid ? <Path d={solid} stroke={accentText} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
        {dotted ? <Path d={dotted} stroke={accentText} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray="1 5" /> : null}
      </Svg>
      {!thumb && drawn.geo.start ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: drawn.geo.start.x - EGG / 2, top: drawn.geo.start.y - EGG / 2 }}>
          <Egg state="planned" color={palette.ink} size={EGG} label={null} />
        </View>
      ) : null}
      {!thumb && drawn.geo.end ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: drawn.geo.end.x - EGG / 2, top: drawn.geo.end.y - EGG / 2 }}>
          <Egg state={end === 'now' ? 'now' : 'done'} color={end === 'now' ? undefined : accentText} size={EGG} label={null} />
        </View>
      ) : null}
    </View>
  )
}
