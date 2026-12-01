// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { decodeTrackText, encodeTrackText, TRACK_CODEC } from '../../engine/codec'
import { EFFORT_TARGETS_M } from '../../engine/analysis'
import { paceSecPerKm } from '../../engine/geo'
import { emptyRejectCounts, type Split, type TrackPoint } from '../../engine/types'
import type { RunLoad } from '../../engine/readiness'
import type { FinishedRun, RunSummary } from '../../engine/summary'
import type { RunPlan } from '@goose/flock-events'
import type { Db, Row, SqlValue } from '../db'
import { type Ctx, type RepoOptions, fromJson, makeCtx, newId, nn, softDelete, toJson, upsert } from './base'

export type Feel = 'too_easy' | 'right' | 'too_hard' | 'pain'
export type RunSource = 'recorded' | 'manual' | 'timed' | 'gpx' | 'tcx' | 'fit'
export type ReportState = 'none' | 'pending' | 'sent'

/** What Repr (or the user) asked this run to be: handed over at start, kept for the report back. The shape is
 *  @goose/flock-events' RunPlan (stored as JSON in `run.plan` and `recording.meta`, so old rows still read). */
export type { RunPlan }

export interface RunRow {
  id: string
  name?: string
  source: RunSource
  startedAt: number
  endedAt: number
  elapsedMs: number
  movingMs: number
  distanceM: number
  avgPaceSecPerKm?: number
  elevationGainM?: number
  elevationLossM?: number
  caloriesKcal?: number
  avgHeartRate?: number
  hasTrack: boolean
  shoeId?: string
  notes?: string
  feel?: Feel
  rpe?: number
  programDayId?: string
  reportState: ReportState
  /** The same states for the report to Nibbl, independent of Repr's. */
  nibblState: ReportState
  reportedAt?: number
  updatedAt: number
}

export interface Run extends RunRow {
  summary: RunSummary
  splits: Split[]
  plan?: RunPlan
}

export interface NewRun {
  id?: string
  name?: string | null
  source?: RunSource
  /** Import dedupe key; with `source` it is unique. */
  externalId?: string
  finished: FinishedRun
  shoeId?: string | null
  notes?: string | null
  feel?: Feel | null
  rpe?: number | null
  programDayId?: string | null
  plan?: RunPlan | null
  /** Default: 'pending' for recorded runs (report back to Repr), 'none' for everything else. */
  reportState?: ReportState
  /** Default: 'none'. The recorder passes 'pending' when "Send runs to Nibbl" is on. */
  nibblState?: ReportState
}

export interface ManualRunInput {
  /** 'manual' (default) is a run entered by hand; 'timed' is a time-only run recorded without GPS (distance may be 0). */
  source?: 'manual' | 'timed'
  startedAt: number
  distanceM: number
  movingMs: number
  name?: string | null
  shoeId?: string | null
  notes?: string | null
  feel?: Feel | null
  rpe?: number | null
  programDayId?: string | null
  elevationGainM?: number
  reportState?: ReportState
  nibblState?: ReportState
}

export type RunPatch = Partial<Pick<NewRun, 'name' | 'shoeId' | 'notes' | 'feel' | 'rpe' | 'programDayId' | 'plan'>>

const LIGHT = `id,name,source,started_at,ended_at,elapsed_ms,moving_ms,distance_m,avg_pace_s_km,elevation_gain_m,elevation_loss_m,
  calories_kcal,avg_hr,sample_count,shoe_id,notes,feel,rpe,program_day_id,report_state,nibbl_state,reported_at,updated_at`

function mapRow(r: Row): RunRow {
  return {
    id: r.id as string,
    name: nn(r.name as string | null),
    source: r.source as RunSource,
    startedAt: r.started_at as number,
    endedAt: r.ended_at as number,
    elapsedMs: r.elapsed_ms as number,
    movingMs: r.moving_ms as number,
    distanceM: r.distance_m as number,
    avgPaceSecPerKm: nn(r.avg_pace_s_km as number | null),
    elevationGainM: nn(r.elevation_gain_m as number | null),
    elevationLossM: nn(r.elevation_loss_m as number | null),
    caloriesKcal: nn(r.calories_kcal as number | null),
    avgHeartRate: nn(r.avg_hr as number | null),
    hasTrack: (r.sample_count as number) > 0,
    shoeId: nn(r.shoe_id as string | null),
    notes: nn(r.notes as string | null),
    feel: nn(r.feel as Feel | null),
    rpe: nn(r.rpe as number | null),
    programDayId: nn(r.program_day_id as string | null),
    reportState: r.report_state as ReportState,
    nibblState: r.nibbl_state as ReportState,
    reportedAt: nn(r.reported_at as number | null),
    updatedAt: r.updated_at as number,
  }
}

export function manualFinished(m: ManualRunInput): FinishedRun {
  const summary: RunSummary = {
    v: 1,
    startedAt: m.startedAt,
    endedAt: m.startedAt + m.movingMs,
    elapsedMs: m.movingMs,
    movingMs: m.movingMs,
    pausedMs: 0,
    distanceM: m.distanceM,
    avgPaceSecPerKm: paceSecPerKm(m.distanceM, m.movingMs),
    avgSpeedMps: m.movingMs > 0 ? m.distanceM / (m.movingMs / 1000) : null,
    elevationGainM: m.elevationGainM ?? 0,
    elevationLossM: 0,
    minAltitudeM: null,
    maxAltitudeM: null,
    avgHeartRate: null,
    maxHeartRate: null,
    avgCadence: null,
    caloriesKcal: null,
    calorieWeightKg: 70,
    calorieUsedDefaultWeight: true,
    splitDistanceM: 1000,
    bestEfforts: [],
    laps: [],
    quality: { acceptedFixes: 0, rejectedFixes: 0, rejectionCounts: emptyRejectCounts(), gaps: [], gapMs: 0, autoPauses: 0, segments: 0 },
  }
  return { summary, splits: [], track: [] }
}

export function createRunRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)

  async function get(id: string): Promise<Run | null> {
    const r = await db.get(`SELECT ${LIGHT}, summary, splits, plan FROM run WHERE id=? AND deleted=0`, [id])
    if (!r) return null
    return {
      ...mapRow(r),
      summary: fromJson<RunSummary>(r.summary, null as never),
      splits: fromJson<Split[]>(r.splits, []),
      plan: r.plan ? fromJson<RunPlan | undefined>(r.plan, undefined) : undefined,
    }
  }

  const repo = {
    get,

    /** Save a finished run. Idempotent on (source, externalId): a second import returns the first. */
    async create(input: NewRun): Promise<{ run: Run; created: boolean }> {
      const source = input.source ?? 'recorded'
      if (input.externalId) {
        const dup = await db.get<{ id: string }>('SELECT id FROM run WHERE source=? AND external_id=? AND deleted=0', [source, input.externalId])
        if (dup) return { run: (await get(dup.id))!, created: false }
      }
      const { summary, splits, track } = input.finished
      const id = input.id ?? newId('run_')
      await upsert(ctx, 'run', {
        id,
        name: input.name ?? null,
        source,
        external_id: input.externalId ?? null,
        started_at: summary.startedAt,
        ended_at: summary.endedAt,
        elapsed_ms: summary.elapsedMs,
        moving_ms: summary.movingMs,
        distance_m: summary.distanceM,
        avg_pace_s_km: summary.avgPaceSecPerKm,
        elevation_gain_m: summary.elevationGainM,
        elevation_loss_m: summary.elevationLossM,
        calories_kcal: summary.caloriesKcal,
        avg_hr: summary.avgHeartRate,
        sample_count: track.length,
        samples: track.length ? encodeTrackText(track) : null,
        samples_codec: track.length ? TRACK_CODEC : null,
        summary: toJson(summary),
        splits: toJson(splits),
        shoe_id: input.shoeId ?? null,
        notes: input.notes ?? null,
        feel: input.feel ?? null,
        rpe: input.rpe ?? null,
        program_day_id: input.programDayId ?? null,
        plan: input.plan ? toJson(input.plan) : null,
        report_state: input.reportState ?? (source === 'recorded' ? 'pending' : 'none'),
        nibbl_state: input.nibblState ?? 'none',
        reported_at: null,
      })
      return { run: (await get(id))!, created: true }
    },

    /** A run entered by hand or recorded time-only (no GPS): distance and time only. */
    async createManual(m: ManualRunInput): Promise<Run> {
      const r = await repo.create({
        source: m.source ?? 'manual',
        name: m.name,
        finished: manualFinished(m),
        shoeId: m.shoeId,
        notes: m.notes,
        feel: m.feel,
        rpe: m.rpe,
        programDayId: m.programDayId,
        reportState: m.reportState ?? 'none',
        nibblState: m.nibblState ?? 'none',
      })
      return r.run
    },

    /** The decoded track (about 7 bytes per point on disk). Empty for manual and treadmill runs. */
    async track(id: string): Promise<TrackPoint[]> {
      const r = await db.get<{ samples: string | null; samples_codec: string | null }>('SELECT samples, samples_codec FROM run WHERE id=? AND deleted=0', [id])
      if (!r?.samples) return []
      if (r.samples_codec !== TRACK_CODEC) throw new Error(`Unknown track codec ${r.samples_codec}`)
      return decodeTrackText(r.samples)
    },

    async list(o: { limit?: number; before?: number; since?: number; shoeId?: string } = {}): Promise<RunRow[]> {
      const where = ['deleted=0', 'started_at<?', 'started_at>=?']
      const params: SqlValue[] = [o.before ?? Number.MAX_SAFE_INTEGER, o.since ?? 0]
      if (o.shoeId) {
        where.push('shoe_id=?')
        params.push(o.shoeId)
      }
      const rows = await db.all(`SELECT ${LIGHT} FROM run WHERE ${where.join(' AND ')} ORDER BY started_at DESC LIMIT ?`, [...params, o.limit ?? 50])
      return rows.map(mapRow)
    },

    async update(id: string, patch: RunPatch): Promise<void> {
      const col: Record<keyof RunPatch, string> = { name: 'name', shoeId: 'shoe_id', notes: 'notes', feel: 'feel', rpe: 'rpe', programDayId: 'program_day_id', plan: 'plan' }
      const sets: string[] = []
      const p: SqlValue[] = []
      for (const [k, v] of Object.entries(patch) as [keyof RunPatch, unknown][]) {
        if (v === undefined) continue
        if (!col[k]) throw new Error(`Unknown run field ${k}`)
        sets.push(`${col[k]}=?`)
        p.push(k === 'plan' ? (v ? toJson(v) : null) : (v as SqlValue))
      }
      if (!sets.length) return
      await db.run(`UPDATE run SET ${sets.join(',')}, updated_at=? WHERE id=? AND deleted=0`, [...p, ctx.now(), id])
    },

    async remove(id: string): Promise<void> {
      await softDelete(ctx, 'run', 'id=?', [id])
    },

    /** Undo of Discard and Delete: clears the soft delete and stamps updated_at. False when there was nothing to
     *  restore, or when the same file was imported again in the meantime (the import key is unique among live rows). */
    async restore(id: string): Promise<boolean> {
      try {
        const r = await db.run('UPDATE run SET deleted=0, updated_at=? WHERE id=? AND deleted=1', [ctx.now(), id])
        return r.changes > 0
      } catch {
        return false
      }
    },

    /** Trim end: rewrite the summary columns, splits and track of one run. Name, feel, shoe, notes, plan and report
     *  state stay. */
    async replaceFinished(id: string, finished: FinishedRun): Promise<void> {
      const { summary, splits, track } = finished
      await db.run(
        `UPDATE run SET started_at=?, ended_at=?, elapsed_ms=?, moving_ms=?, distance_m=?, avg_pace_s_km=?, elevation_gain_m=?,
           elevation_loss_m=?, calories_kcal=?, avg_hr=?, sample_count=?, samples=?, samples_codec=?, summary=?, splits=?, updated_at=?
         WHERE id=? AND deleted=0`,
        [
          summary.startedAt,
          summary.endedAt,
          summary.elapsedMs,
          summary.movingMs,
          summary.distanceM,
          summary.avgPaceSecPerKm,
          summary.elevationGainM,
          summary.elevationLossM,
          summary.caloriesKcal,
          summary.avgHeartRate,
          track.length,
          track.length ? encodeTrackText(track) : null,
          track.length ? TRACK_CODEC : null,
          toJson(summary),
          toJson(splits),
          ctx.now(),
          id,
        ],
      )
    },

    async totals(o: { since?: number; until?: number } = {}): Promise<{ runs: number; distanceM: number; movingMs: number }> {
      const r = await db.get<{ n: number; d: number | null; t: number | null }>(
        'SELECT COUNT(*) n, SUM(distance_m) d, SUM(moving_ms) t FROM run WHERE deleted=0 AND started_at>=? AND started_at<?',
        [o.since ?? 0, o.until ?? Number.MAX_SAFE_INTEGER],
      )
      return { runs: r?.n ?? 0, distanceM: r?.d ?? 0, movingMs: r?.t ?? 0 }
    },

    /** For the readiness read-out: every run's date, distance, time and effort, no tracks decoded. */
    async loads(since = 0): Promise<RunLoad[]> {
      const rows = await db.all<{ started_at: number; distance_m: number; moving_ms: number; rpe: number | null }>(
        'SELECT started_at, distance_m, moving_ms, rpe FROM run WHERE deleted=0 AND started_at>=? ORDER BY started_at',
        [since],
      )
      return rows.map((r) => ({ startedAt: r.started_at, distanceM: r.distance_m, movingMs: r.moving_ms, rpe: r.rpe }))
    },

    /** Best value per target distance across all runs, with the run it came from, plus the longest run. */
    async personalBests(o: { excludeRunId?: string } = {}): Promise<{ efforts: Array<{ distanceM: number; durationMs: number; runId: string; startedAt: number }>; longest: { runId: string; distanceM: number; startedAt: number } | null }> {
      const rows = (await db.all<{ id: string; started_at: number; distance_m: number; summary: string }>('SELECT id, started_at, distance_m, summary FROM run WHERE deleted=0')).filter((r) => r.id !== o.excludeRunId)
      const best = new Map<number, { distanceM: number; durationMs: number; runId: string; startedAt: number }>()
      let longest: { runId: string; distanceM: number; startedAt: number } | null = null
      for (const r of rows) {
        if (!longest || r.distance_m > longest.distanceM) longest = { runId: r.id, distanceM: r.distance_m, startedAt: r.started_at }
        for (const e of fromJson<RunSummary | null>(r.summary, null)?.bestEfforts ?? []) {
          const cur = best.get(e.distanceM)
          if (!cur || e.durationMs < cur.durationMs) best.set(e.distanceM, { distanceM: e.distanceM, durationMs: e.durationMs, runId: r.id, startedAt: r.started_at })
        }
      }
      return { efforts: EFFORT_TARGETS_M.map((d) => best.get(d)).filter((x): x is NonNullable<typeof x> => !!x), longest }
    },

    // ── report back to Repr ────────────────────────────────────────────────
    async pendingReports(limit = 20): Promise<RunRow[]> {
      const rows = await db.all(`SELECT ${LIGHT} FROM run WHERE deleted=0 AND report_state='pending' ORDER BY started_at LIMIT ?`, [limit])
      return rows.map(mapRow)
    },

    async setReportState(id: string, state: ReportState): Promise<void> {
      await db.run('UPDATE run SET report_state=?, reported_at=?, updated_at=? WHERE id=? AND deleted=0', [state, state === 'sent' ? ctx.now() : null, ctx.now(), id])
    },

    // ── report to Nibbl ────────────────────────────────────────────────────
    async pendingNibbl(limit = 20): Promise<RunRow[]> {
      const rows = await db.all(`SELECT ${LIGHT} FROM run WHERE deleted=0 AND nibbl_state='pending' ORDER BY started_at LIMIT ?`, [limit])
      return rows.map(mapRow)
    },

    async setNibblState(id: string, state: ReportState): Promise<void> {
      await db.run('UPDATE run SET nibbl_state=?, updated_at=? WHERE id=? AND deleted=0', [state, ctx.now(), id])
    },
  }
  return repo
}
export type RunRepo = ReturnType<typeof createRunRepo>
