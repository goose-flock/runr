# Data layer

Everything under `src/data/` is plain TypeScript with no React Native imports except the `expo-sqlite` adapter in
`db.ts`. It runs headless under `npm test` on `node:sqlite`. The shape is deliberately the same as Repr's
data layer: a tiny async `Db` interface, migrations by `PRAGMA user_version`, repositories that take a
`Db` and an injectable clock, soft deletes and `updated_at` on the rows.
Runr has no sync client; the sync columns keep the schema the same as Repr's.

```
 recorder (src/engine)  ──finish──▶  FinishedRun { summary, splits, track }
 GPX / TCX / FIT (src/import) ─────▶        │
 manual entry ─────────────────────▶        ▼
                                     RunRepo.create ──▶ SQLite (schema.ts)
 RecorderState JSON ──▶ RecordingRepo (checkpoint, single row, this phone only)
```

## Tables

| Table | Rows | In `SYNC_TABLES` | Notes |
| --- | --- | --- | --- |
| `run` | one per run | yes | scalar columns for lists and totals; `summary` (JSON `RunSummary`), `splits` (JSON), `samples` (base64 of the delta/varint track, `samples_codec = 'rd1'`), `shoe_id`, `notes`, `feel`, `rpe`, `program_day_id`, `plan`, `report_state` (`none`/`pending`/`sent`), `external_id` |
| `shoe` | one per pair | yes | `retire_after_m`, `start_distance_m` (miles already on it), default and favourite flags, `retired_at` |
| `setting` | one per key | yes | JSON values; typed defaults in `repo/settings.ts` |
| `recording` | at most one (`id = 'current'`) | no | the `RecorderState` JSON of the run in progress, rewritten every few seconds; `meta` holds the program day, plan and shoe chosen before the start |

| `local_kv` | one per key | no | this phone's own state as JSON: the plan waiting from Repr (`plan.*`), the timed run clock (`run.*`), UI choices (`ui.*`); never in a backup |

Five tables, `user_version` 3. Every table but `local_kv` has `updated_at` and a soft-delete flag; `SYNC_TABLES` lists the three Repr would sync, and nothing in Runr sends them anywhere. Units are metres, milliseconds and seconds in the database; km/mi is a setting.

## Repositories

```ts
const db = await openDb()               // expo-sqlite, migrates
const repos = createRepos(db)           // { runs, shoes, settings, recording, local }

const { run, created } = await repos.runs.create({ finished })          // from engine summarize()
const imported = await repos.runs.create({ source: 'gpx', externalId: importKey(a, f), finished: f })
await repos.runs.createManual({ startedAt, distanceM, movingMs })       // no GPS
const rows = await repos.runs.list({ limit: 50 })                       // never decodes tracks
const track = await repos.runs.track(run.id)                            // decode on demand
const pending = await repos.runs.pendingReports()                       // report back to Repr
```

- `create` is idempotent on (`source`, `externalId`): importing the same file twice returns the first run.
- Recorded runs start with `report_state = 'pending'`; imports and manual runs with `'none'`.
- `list()` selects only the light columns. The track (about 12-13 bytes per kept point, about 40 kB of text per hour)
  is read by `track(id)` only.
- Shoe mileage is computed in SQL (`start_distance_m` plus assigned, undeleted runs); status is `active`,
  `approaching` (90 %), `retire-now`, `retired`.

## Sync

`SYNC_TABLES = ['shoe', 'run', 'setting']`; `changedSince` and `applyRemote` are Repr's, unchanged. Runr has no sync client
(no outbox, no delta pull); the sync columns keep the schema the same as Repr's. A run row carries its track as base64
TEXT (not a BLOB) so the flock's JSON blob rows could move it as is; the tests push a run row from one database into
another and decode the track there.

## Shared with Repr

Some files are copied from, or shaped after, Repr's data layer.

| File here | What differs from Repr's |
| --- | --- |
| `src/data/db.ts` | `Db`, the migration runner and the drivers come from `@goose/data-core`; here only the database name `runr.db` and the migration list |
| `src/data/repo/base.ts` | `changedSince` and `applyRemote` come from `@goose/data-core`; here `SYNC_TABLES` is `['shoe','run','setting']` |
| `src/data/schema.ts` | the tables; the `Migration` shape and `SYNC_COLUMNS` come from `@goose/data-core` |
| `src/flock/reprReport.ts` | the `Repr*` types (`ExternalSessionInput`, `Feel`, and the event types) are imported from `@goose/flock-events`, not copied |
| `src/data/__tests__/helpers.ts` | `setup()` builds Runr's repos |

`engine/codec.ts` (varint columns and dependency-free base64, works on Hermes), `import/xml.ts` (tolerant XML reader),
`import/fit.ts` (FIT reader) and `engine/naming.ts` are written here and used only by Runr.
