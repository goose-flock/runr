// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Versioned SQLite migrations for runr v2. The migration runner, the Migration shape and SYNC_COLUMNS come from
 * @goose/data-core; the tables are runr's.
 *
 * Rules (same as Repr v2):
 *  - Never edit a shipped migration; append a new one.
 *  - Every synced table carries id (TEXT pk), updated_at (epoch ms) and deleted (0/1) so the flock's blob sync
 *    can push/pull any row and soft-delete it.
 *  - Real units everywhere: metres, seconds/milliseconds. Display units (km/mi) are a setting.
 */

import { SYNC_COLUMNS, type Migration } from '@goose/data-core'

export type { Migration }
const SYNC = SYNC_COLUMNS

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial',
    sql: `
-- ── Shoes ────────────────────────────────────────────────────────────────────
CREATE TABLE shoe (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  nickname TEXT,
  retire_after_m REAL,                 -- retirement distance in metres, null = never
  start_distance_m REAL NOT NULL DEFAULT 0, -- already on the shoe when it was added
  is_default INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  retired_at INTEGER,
  ${SYNC}
);
CREATE INDEX shoe_updated ON shoe(updated_at);

-- ── Runs ─────────────────────────────────────────────────────────────────────
-- Scalar columns are for listing and totals without decoding anything; summary holds the full RunSummary.
CREATE TABLE run (
  id TEXT PRIMARY KEY,
  name TEXT,
  source TEXT NOT NULL DEFAULT 'recorded',   -- recorded | manual | gpx | tcx | fit
  external_id TEXT,                          -- import dedupe key: <format>:<start>
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  moving_ms INTEGER NOT NULL,
  distance_m REAL NOT NULL,
  avg_pace_s_km REAL,
  elevation_gain_m REAL,
  elevation_loss_m REAL,
  calories_kcal REAL,
  avg_hr INTEGER,
  sample_count INTEGER NOT NULL DEFAULT 0,
  samples TEXT,                              -- base64 of the delta/varint track (engine/codec.ts), null for manual runs
  samples_codec TEXT,                        -- 'rd1'
  summary TEXT NOT NULL,                     -- JSON RunSummary
  splits TEXT NOT NULL DEFAULT '[]',         -- JSON Split[]
  shoe_id TEXT REFERENCES shoe(id),
  notes TEXT,
  feel TEXT,                                 -- too_easy | right | too_hard | pain (Repr's vocabulary)
  rpe INTEGER,                               -- 1..10
  program_day_id TEXT,                       -- Repr program day this run was started from
  plan TEXT,                                 -- JSON target (distance / pace / description) handed over by Repr
  report_state TEXT NOT NULL DEFAULT 'none', -- none | pending | sent  (report back to Repr)
  reported_at INTEGER,
  ${SYNC}
);
CREATE INDEX run_started ON run(started_at);
CREATE INDEX run_shoe ON run(shoe_id);
CREATE INDEX run_report ON run(report_state) WHERE report_state = 'pending';
CREATE INDEX run_updated ON run(updated_at);
CREATE UNIQUE INDEX run_external ON run(source, external_id) WHERE external_id IS NOT NULL;

-- ── Settings ─────────────────────────────────────────────────────────────────
CREATE TABLE setting (
  id TEXT PRIMARY KEY,                 -- the setting key
  value TEXT NOT NULL,                 -- JSON
  ${SYNC}
);

-- ── In-flight recording (not synced) ─────────────────────────────────────────
-- One row, id 'current': the RecorderState JSON, rewritten every few seconds, so a run survives the OS killing
-- the app. Cleared when the run is saved or discarded.
CREATE TABLE recording (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',     -- program_day_id, plan, shoe chosen before the start
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
`,
  },
  {
    version: 2,
    name: 'run_external_live_only',
    // The unique import key must ignore soft-deleted rows, or re-importing a file after deleting its run fails.
    sql: `
DROP INDEX run_external;
CREATE UNIQUE INDEX run_external ON run(source, external_id) WHERE external_id IS NOT NULL AND deleted = 0;
`,
  },
  {
    version: 3,
    name: 'local_kv',
    // This phone's own state (the plan waiting from Repr, the timed run clock, UI choices). Not a synced table: no
    // updated_at/deleted columns, never in SYNC_TABLES, never in a backup. Namespaced keys: plan.*, run.*, ui.*, dev.*.
    sql: `
CREATE TABLE local_kv (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
  {
    version: 4,
    name: 'run_nibbl_state',
    // The second report target: Nibbl (food), next to Repr. Existing runs stay 'none', so nothing old floods Nibbl.
    sql: `
ALTER TABLE run ADD COLUMN nibbl_state TEXT NOT NULL DEFAULT 'none'; -- none | pending | sent  (report to Nibbl)
CREATE INDEX run_nibbl ON run(nibbl_state) WHERE nibbl_state = 'pending';
`,
  },
]

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version
export const TABLES = ['shoe', 'run', 'setting', 'recording', 'local_kv'] as const
