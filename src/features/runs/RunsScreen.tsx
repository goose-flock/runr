// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { Body, Figure, Label, Mark, Pill, Screen, UndoBar, useTheme } from '@goose/ui-native'
import { useRepos } from '../../app/_db'
import type { RunRow } from '../../data/repo/run'
import { DEFAULT_SETTINGS } from '../../data/repo/settings'
import { deviceTzOffsetMin, type Units } from '../../lib/format'
import { WordFigure } from '../ready/parts'
import { FigureRow, type FigureCell } from '../detail/FigureRow'
import { RouteLine } from '../route/RouteLine'
import { weekModel, type WeekModel } from '../week/model'
import { WeekEggs } from '../week/WeekEggs'
import { type PersonalBests, recordCells, rowFigures, rowLabel, thumbKind, weekKm } from './logic'
import { clearUndo, useUndoOffer } from './undo'

const PAGE = 50
const DAY = 86_400_000

interface Loaded {
  status: 'loading' | 'ready' | 'error'
  rows: RunRow[]
  more: boolean
  units: Units
  week: WeekModel | null
  records: PersonalBests | null
  total: number
  zoneM: number
}

const EMPTY: Loaded = { status: 'loading', rows: [], more: false, units: DEFAULT_SETTINGS.units, week: null, records: null, total: 0, zoneM: DEFAULT_SETTINGS.privacyZoneM }

function Row({ row, units, tz, zoneM }: { row: RunRow; units: Units; tz: number; zoneM: number }) {
  const { palette } = useTheme()
  const figs = rowFigures(row, units)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${rowLabel(row, tz)}. ${figs.map((f) => `${f.value} ${f.unit ?? ''}`.trim()).join(', ')}`}
      onPress={() => router.push({ pathname: '/runs/[id]', params: { id: row.id } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        minHeight: 76,
        paddingVertical: 12,
        borderTopWidth: 1,
        borderTopColor: palette.hair,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <View style={{ width: 72, height: 64, justifyContent: 'center', alignItems: 'center' }}>
        {thumbKind(row, zoneM) === 'line' ? <RouteLine runId={row.id} height={64} variant="thumb" /> : null}
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <Label tone="ink3" numberOfLines={1}>
          {rowLabel(row, tz)}
        </Label>
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'baseline' }}>
          {figs.map((f, i) => (
            <Figure key={i} value={f.value} unit={f.unit} size="list" />
          ))}
        </View>
      </View>
    </Pressable>
  )
}

/** Runs: the week as eggs, three records, then every run newest first with a line thumbnail. No slab: nothing is asked here. */
export function RunsScreen() {
  const repos = useRepos()
  const [s, setS] = useState<Loaded>(EMPTY)
  const loadingMore = useRef(false)
  const undo = useUndoOffer()
  const tz = deviceTzOffsetMin()

  const load = useCallback(async () => {
    try {
      const now = Date.now()
      const settings = await repos.settings.all()
      const [rows, loads, pb, totals] = await Promise.all([
        repos.runs.list({ limit: PAGE }),
        repos.runs.loads(now - 8 * DAY),
        repos.runs.personalBests(),
        repos.runs.totals(),
      ])
      setS({
        status: 'ready',
        rows,
        more: rows.length === PAGE,
        units: settings.units,
        week: weekModel(loads, null, now, deviceTzOffsetMin(now), settings.units),
        records: pb,
        total: totals.runs,
        zoneM: settings.privacyZoneM,
      })
    } catch {
      setS((cur) => ({ ...cur, status: 'error' }))
    }
  }, [repos])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  const loadMore = async () => {
    if (loadingMore.current || !s.more || !s.rows.length) return
    loadingMore.current = true
    try {
      const next = await repos.runs.list({ limit: PAGE, before: s.rows[s.rows.length - 1].startedAt })
      setS((cur) => ({ ...cur, rows: [...cur.rows, ...next], more: next.length === PAGE }))
    } catch {
      /* the next scroll tries again */
    } finally {
      loadingMore.current = false
    }
  }

  // eslint-disable-next-line react-hooks/purity
  const cells = s.records ? recordCells(s.records, Date.now(), s.units) : null
  const recordCellsUi: FigureCell[] | null = cells
    ? cells.map((c) => ({
        figure: c.figure,
        label: c.label,
        accent: c.isNew,
        tone: c.isNew ? 'accent' : 'ink3',
        onPress: () => router.push({ pathname: '/runs/[id]', params: { id: c.runId } }),
      }))
    : null

  const header = (
    <View style={{ paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 16, minHeight: 60 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Mark size={20} />
          <Label tone="ink" accessibilityRole="header">
            Runs
          </Label>
        </View>
        <Pill label="+ Add" height={44} onPress={() => router.push('/runs/add')} accessibilityLabel="Add a run" />
      </View>
      {s.week ? (
        <View style={{ marginTop: 20 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 12 }}>
            <Label tone="ink3">This week</Label>
            <Figure value={s.week.soFarM > 0 ? weekKm(s.week.soFarM, s.units) : '0'} unit={s.units.toUpperCase()} size="list" />
          </View>
          <WeekEggs days={s.week.days} units={s.units} collapseEmpty />
        </View>
      ) : null}
      {recordCellsUi ? (
        <View style={{ marginTop: 28 }}>
          <Label tone="ink3" style={{ marginBottom: 12 }}>
            Records
          </Label>
          <View style={{ gap: 12 }}>
            {Array.from({ length: Math.ceil(recordCellsUi.length / 3) }, (_, i) => (
              <FigureRow key={i} cells={recordCellsUi.slice(i * 3, i * 3 + 3)} />
            ))}
          </View>
        </View>
      ) : null}
      <View style={{ height: recordCellsUi ? 20 : 4 }} />
    </View>
  )

  let body: ReactNode
  if (s.status === 'error') {
    body = (
      <View style={{ paddingTop: 24, gap: 16, alignItems: 'flex-start' }}>
        <Body size="display">Your runs couldn&apos;t be read.</Body>
        <Pill label="Try again" height={44} onPress={() => void load()} />
      </View>
    )
  } else if (s.status === 'ready' && s.rows.length === 0 && s.total === 0) {
    body = (
      <View style={{ paddingTop: 24, gap: 12, alignItems: 'flex-start' }}>
        <WordFigure text="No runs yet." size="row" />
        <Body tone="ink2">Tap RUN to record one.</Body>
        <Pill label="Import a file" height={44} onPress={() => router.push('/runs/add')} style={{ marginTop: 8 }} />
      </View>
    )
  }

  return (
    <Screen
      mode="theme"
      scroll={false}
      footer={undo ? <UndoBar label={undo.label} token={undo.token} onUndo={() => void repos.runs.restore(undo.runId).then(() => { clearUndo(undo.token); void load() })} onExpire={() => clearUndo(undo.token)} /> : undefined}
    >
      <FlatList
        data={s.status === 'ready' ? s.rows : []}
        keyExtractor={(r) => r.id}
        renderItem={({ item }) => <Row row={item} units={s.units} tz={tz} zoneM={s.zoneM} />}
        ListHeaderComponent={<>{header}</>}
        ListFooterComponent={<>{body}</>}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.6}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
      />
    </Screen>
  )
}
