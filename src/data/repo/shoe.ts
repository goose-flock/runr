// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Db, Row } from '../db'
import { type Ctx, type RepoOptions, bool, makeCtx, newId, nn, softDelete, upsert } from './base'

export type RetirementStatus = 'active' | 'approaching' | 'retire-now' | 'retired'

export interface Shoe {
  id: string
  name: string
  nickname?: string
  retireAfterM?: number
  startDistanceM: number
  isDefault: boolean
  isFavorite: boolean
  retiredAt?: number
}

export interface ShoeUsage extends Shoe {
  /** Distance on the shoe: what it had when added plus every run assigned to it. */
  distanceM: number
  runCount: number
  lastUsedAt?: number
  remainingM?: number
  status: RetirementStatus
}

const WARN_RATIO = 0.9

export type ShoeInput = Partial<Omit<Shoe, 'id'>> & { name: string }

const map = (r: Row): Shoe => ({
  id: r.id as string,
  name: r.name as string,
  nickname: nn(r.nickname as string | null),
  retireAfterM: nn(r.retire_after_m as number | null),
  startDistanceM: r.start_distance_m as number,
  isDefault: bool(r.is_default),
  isFavorite: bool(r.is_favorite),
  retiredAt: nn(r.retired_at as number | null),
})

export function createShoeRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)

  const repo = {
    async get(id: string): Promise<Shoe | null> {
      const r = await db.get('SELECT * FROM shoe WHERE id=? AND deleted=0', [id])
      return r ? map(r) : null
    },

    async save(input: ShoeInput & { id?: string }): Promise<Shoe> {
      const id = input.id ?? newId('shoe_')
      const cur = input.id ? await repo.get(id) : null
      const v = { ...(cur ?? { startDistanceM: 0, isDefault: false, isFavorite: false }), ...input }
      await db.transaction(async () => {
        if (v.isDefault) await db.run('UPDATE shoe SET is_default=0, updated_at=? WHERE is_default=1 AND id<>? AND deleted=0', [ctx.now(), id])
        await upsert(ctx, 'shoe', {
          id,
          name: v.name,
          nickname: v.nickname ?? null,
          retire_after_m: v.retireAfterM ?? null,
          start_distance_m: v.startDistanceM,
          is_default: v.isDefault ? 1 : 0,
          is_favorite: v.isFavorite ? 1 : 0,
          retired_at: v.retiredAt ?? null,
        })
      })
      return (await repo.get(id))!
    },

    async setDefault(id: string | null): Promise<void> {
      await db.transaction(async () => {
        await db.run('UPDATE shoe SET is_default=0, updated_at=? WHERE is_default=1 AND deleted=0', [ctx.now()])
        if (id) await db.run('UPDATE shoe SET is_default=1, updated_at=? WHERE id=? AND deleted=0 AND retired_at IS NULL', [ctx.now(), id])
      })
    },

    async retire(id: string, at = ctx.now()): Promise<void> {
      await db.run('UPDATE shoe SET retired_at=?, is_default=0, updated_at=? WHERE id=? AND deleted=0', [at, ctx.now(), id])
    },

    async unretire(id: string): Promise<void> {
      await db.run('UPDATE shoe SET retired_at=NULL, updated_at=? WHERE id=? AND deleted=0', [ctx.now(), id])
    },

    /** Soft delete; runs keep their shoe_id so history stays attributable (the shoe just stops being listed). */
    async remove(id: string): Promise<void> {
      await softDelete(ctx, 'shoe', 'id=?', [id])
    },

    async defaultShoe(): Promise<Shoe | null> {
      const r = await db.get('SELECT * FROM shoe WHERE is_default=1 AND retired_at IS NULL AND deleted=0 LIMIT 1')
      return r ? map(r) : null
    },

    /** Shoes with mileage: active first, then default, favourite, most recently used. */
    async list(o: { includeRetired?: boolean } = {}): Promise<ShoeUsage[]> {
      const rows = await db.all(
        `SELECT s.*, COALESCE(u.d, 0) AS used_m, COALESCE(u.n, 0) AS used_n, u.last AS used_last
         FROM shoe s LEFT JOIN (
           SELECT shoe_id, SUM(distance_m) d, COUNT(*) n, MAX(started_at) last FROM run WHERE deleted=0 AND shoe_id IS NOT NULL GROUP BY shoe_id
         ) u ON u.shoe_id = s.id
         WHERE s.deleted=0 ${o.includeRetired === false ? 'AND s.retired_at IS NULL' : ''}`,
      )
      const out = rows.map((r): ShoeUsage => {
        const shoe = map(r)
        const distanceM = shoe.startDistanceM + (r.used_m as number)
        const status: RetirementStatus =
          shoe.retiredAt !== undefined ? 'retired'
          : shoe.retireAfterM === undefined ? 'active'
          : distanceM >= shoe.retireAfterM ? 'retire-now'
          : distanceM / shoe.retireAfterM >= WARN_RATIO ? 'approaching'
          : 'active'
        return {
          ...shoe,
          distanceM,
          runCount: r.used_n as number,
          lastUsedAt: nn(r.used_last as number | null),
          remainingM: shoe.retireAfterM === undefined ? undefined : Math.max(0, shoe.retireAfterM - distanceM),
          status,
        }
      })
      return out.sort(
        (a, b) =>
          Number(a.retiredAt !== undefined) - Number(b.retiredAt !== undefined) ||
          Number(b.isDefault) - Number(a.isDefault) ||
          Number(b.isFavorite) - Number(a.isFavorite) ||
          (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) ||
          a.name.localeCompare(b.name),
      )
    },
  }
  return repo
}
export type ShoeRepo = ReturnType<typeof createShoeRepo>
