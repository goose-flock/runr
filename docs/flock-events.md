# Flock events: Runr to Repr and Nibbl

Runs are part of a Repr program: Runr does the run and reports back. This is the contract. The types, the validators and the `?e=` codec live in `@goose/flock-events`; Runr keeps the
builders. Code: `src/flock/reprReport.ts` (the event), `src/flock/outbox.ts` and `outboxCore.ts` (sending),
`src/flock/inbox.ts` and `inboxCore.ts` (the plan from Repr). Tests: `reprReport.test.ts`, `outbox.test.ts`, `inbox.test.ts`.

Two events, one in each direction:

| Event | Direction | Section |
| --- | --- | --- |
| `runr.run.completed` v1 | Runr to Repr and to Nibbl | below |
| `repr.run.planned` v1 | Repr to Runr | "The plan from Repr" |

## The envelope

Every flock event is flat: `{ v: 1, type, id, source, issuedAt, ...payload }`. `id` is the idempotency key (1 to 100
characters; for a run it is `runCompletedId(run.id)`), `source` is the app that made the event (`runr`, `repr`), `issuedAt`
is epoch ms when the sender built it. There is no `sentAt`.

## `runr.run.completed` (version 1)

Sent once per saved run to each receiver the runner has enabled: Repr (setting `reportToRepr`, default on) and Nibbl (setting
`reportToNibbl`, default on). It is the same event for both. One event per run, safe to send again.

```jsonc
{
  "v": 1,
  "type": "runr.run.completed",
  "id": "runr:run:run_0lzk3f2a9x1ab",            // runCompletedId(run id): a re-send is a duplicate
  "source": "runr",
  "issuedAt": 1792308600000,                     // epoch ms, when Runr built it
  "session": {                                   // exactly Repr's ExternalSessionInput
    "source": "runr",
    "externalId": "run_0lzk3f2a9x1ab",           // the Runr run id
    "name": "Morning run",                       // the runner's name for it, else a time-of-day default
    "startedAt": 1792307100000,
    "durationSec": 1700,                         // wall time start to finish, pauses included
    "programDayId": "pd_3",                      // only when the run was started from a Repr program day
    "feel": "right",                             // too_easy | right | too_hard | pain, only when given
    "notes": "hot, humid",                       // only when given
    "exercises": [{
      "exerciseId": "run",
      "sets": [{ "kind": "work", "distanceM": 5021, "durationSec": 1650, "rpe": 6,
                 "note": "5.02 km · 5:29/km · +34 m · 151 bpm" }]
    }]
  },
  "run": {                                       // extras Repr may use or ignore
    "id": "run_0lzk3f2a9x1ab",
    "distanceM": 5021, "movingSec": 1650, "elapsedSec": 1700,
    "avgPaceSecPerKm": 328.6, "elevationGainM": 34, "avgHeartRate": 151, "caloriesKcal": 410,
    "splits": [{ "index": 1, "distanceM": 1000, "durationSec": 326, "paceSecPerKm": 326 }],
    "planned": {                                  // what was asked, echoed back (RunPlan); see "What the echo holds"
      "ref": "coach:2026-11-21", "kind": "easy", "distanceM": 5000, "zone": 2, "paceRangeSecPerKm": [390, 420], "description": "Easy run"
    }
  }
}
```

### Rules

- **One set on purpose.** The run is one completed `work` set with the whole distance and the pause-corrected
  (moving) time. Repr derives its `pace` PR from a set of at least 1 km (measurement type `distance_and_duration`) and
  its `distance` PR from the longest set; a set per kilometre would make every run's fastest km a pace PR and every
  run a "1 km distance PR". Splits travel in `run.splits`, not as sets.
- **Two durations.** `session.durationSec` is wall time (Repr sets `completed_at = startedAt + durationSec`);
  `set.durationSec` is moving time. `durationSec >= set.durationSec` always holds.
- **Idempotent.** Repr's `importExternal` dedupes on (`source`, `externalId`). Runr may resend after a lost
  acknowledgement; the second import returns the first session.
- **No location data.** The event carries no coordinates, no track and no heart-rate series. The route stays on the
  phone (and in the runner's own GPX export). Do not add coordinates to this event; a new event with its own consent
  is the way if the coach ever needs routes.
- **Nothing to report is not an error.** A run with no distance or no moving time yields no event (`null`); it stays
  `report_state = 'none'`.
- **Versioning.** `v` changes only for breaking changes; receivers ignore unknown fields. A receiver that sees a
  higher `v` than it knows stores the event untouched and shows nothing.
- **Validation.** `validateRunCompleted(input)` is for the receiver: exactly one exercise `run`, one set, positive
  distance and duration, rpe 1-10, `run.id === session.externalId`. It never throws and lists every problem.

- **What the echo holds** (`run.planned`, add-only). It is the `RunPlan` that was stored with the run: `ref`, `kind`,
  `zone`, `paceRangeSecPerKm` and `intervals` when the plan came from Repr; for an own target set over Repr's plan for
  the day, the target's fields (`distanceM`, `durationSec`, run/walk `intervals`, the pace range only if the pace alert was on)
  with Repr's `ref` and `description: "Own target"`, so Repr counts the run on its day; for the load guard's alternative
  ("Run 3 km instead"), the shortened plan with Repr's `ref`. Runr's single `paceSecPerKm` keeps its meaning (one target
  pace); a range from Repr is `paceRangeSecPerKm`, and Repr maps it back to its coach `RunPlan`.
- **`session.programDayId` only for a real program day.** It is set only when the plan that started the run carried a
  `programDayId` (a manual `program_day` row). A coach reference (`ref` starting `coach:`) never produces one: Runr drops
  the field on arrival and never sends it back.
- **Time-only runs.** A run recorded without GPS reports only when it has a distance (the runner typed one on Finish);
  otherwise `buildRunCompletedEvent` returns `null` and the run stays `none`.

### Field map

| Runr | Repr `ExternalSessionInput` |
| --- | --- |
| run id | `externalId` |
| name (or "Morning/Afternoon/Evening/Night run") | `name` |
| `startedAt` | `startedAt` |
| `elapsedMs / 1000` (not less than moving) | `durationSec` |
| `movingMs / 1000`, `distanceM` | the one set's `durationSec`, `distanceM` |
| `rpe` | the set's `rpe` |
| `feel` (Repr's vocabulary, stored as is) | `feel` |
| `notes` | `notes` |
| `programDayId` | `programDayId` (marks the program day done) |
| pace, climb, heart rate | the set's `note`, human readable only |

## What Repr has to provide

1. **A Run exercise to attach the set to.** The report carries the placeholder `exerciseId: "run"` because Runr cannot
   know the id of Repr's exercise row, and `importExternal` throws `Unknown exercise run` for an id it does not
   have (pinned by a test). The receiver resolves the placeholder by name and substitutes the id with
   `bindRunExercise(session, id)`: `exercises.createCustom({ name: 'Run', category: 'cardio', measurementType:
   'distance_and_duration' })` returns the existing Run exercise if there is one (it finds by name), so it is created
   once. Planned and reported runs then share one exercise and one history for pace PRs.
2. **A receiver.** `validateRunCompleted`, `bindRunExercise`, `sessions.importExternal(event.session)`; when
   `run.planned.ref` starts with `coach:`, also the coach's `reportRun` with the result and the feel. Repr's side is built
   (in Repr's `src/flock/`): its inbox for flock-link, and `repr://runr/report?e=<base64url JSON>` for the fallback below.
3. **The plan out.** `repr.run.planned` for the next run day (next section), and "Start in Runr" opening
   `runr://start?e=<base64url JSON>`.

## The plan from Repr (`repr.run.planned` v1)

Repr tells Runr what run its coach (or a program day) asks for, so Runr can show it with Repr's reason and echo it back
in `run.planned`. Defined in `@goose/flock-events`:

```jsonc
{
  "v": 1,
  "type": "repr.run.planned",
  "id": "repr:run-plan:coach:2026-11-21",    // runPlannedId(ref)
  "source": "repr",
  "issuedAt": 1792308600000,
  "ref": "coach:2026-11-21",                 // Repr's own reference for the day, echoed back verbatim in run.planned.ref
  "programDayId": "pd_3",                    // only for a manual program_day row; never for a coach day
  "date": "2026-11-21",                      // the next planned run day: today, or a later day on a rest day
  "title": "Easy run",
  "reason": "Easy the day before your 16 km long run.",   // optional, 1 to 140 characters, shown verbatim
  "plan": { "kind": "easy", "durationSec": 1800, "zone": 2, "paceSecPerKm": [340, 370],
            "intervals": { "reps": 6, "workSec": 60, "restSec": 30 }, "distanceM": 5000 },
  "week": [                                  // optional: every planned run day of the Monday week that holds `date`, at most 7
    { "date": "2026-11-21", "kind": "easy", "distanceM": 5000 },
    { "date": "2026-11-22", "kind": "long", "distanceM": 16000 }
  ]
}
```

What Runr does with it (`src/flock/inboxCore.ts`, tested in `inbox.test.ts`):

- **Validate first.** `validateRunPlanned` never throws and lists the problems. A `reason` over 140 characters, a `week` of
  more than 7 days, a day outside the week of `date`, or an unknown `kind` makes the whole event invalid. Nothing is shown
  from an invalid event.
- **Drop the stale and the implausible.** An event whose `date` has ended (in the device zone) is dropped. So is an event
  issued more than 24 hours after the phone's clock, or for a day more than 7 days after today. An event older than the
  waiting one (by `issuedAt`) is dropped; a newer one replaces it entirely, so a day Repr removed disappears.
- **Keep only the contract.** Unknown fields are not stored. A `programDayId` on a `coach:` ref is removed on arrival.
- **Store** under `plan.pending` in `local_kv` (this phone's own state: never synced, never in a backup).
- **Today or next.** `planForToday` returns the `RunPlan` (Repr's `ref`, `kind`, `zone`, `paceRangeSecPerKm`, `intervals`,
  `distanceM`, `durationSec`, and Repr's title as the description) only when `date` is today. A later `date` shows as
  `NEXT` on home and the slab stays "Just run".
- **Shown verbatim.** Runr never writes its own reason for Repr's plan.

Arrival: the deep link `runr://start?e=<payload>` (Repr's "Start in Runr"), which
`+native-intent.ts` turns into `/plan?e=...`. A link has no sender to check, so that screen reads the plan, shows it (day,
distance or time, Repr's reason) and stores nothing until the person taps "Use this plan"; "Not now" goes back without writing.
On home, "Not this one" drops a waiting plan.

## Delivery and retry (Runr side)

`run.report_state`: `none` → (recorded run saved) `pending` → (Repr acknowledged) `sent`. The worker
(`reportPending`, `src/flock/outboxCore.ts`) runs on app start, on Done and when the app comes to the front, one at a
time behind a module-level lock. For each pending run it reads the full run, builds the event, hands it to the transport
and calls `setReportState(id, 'sent')` only on `delivered`. A run with nothing to report (no distance or no time) becomes
`none`. With "Send runs to Repr" off the worker sends nothing. After the first run the transport cannot take, the rest
wait for the next pass.

| Transport | Used when | Result |
| --- | --- | --- |
| `@goose/flock-link` `send('com.repr.app', event)` | Repr is installed | `delivered`: stored in Repr's inbox, run becomes `sent`. `not_installed` or `rejected`: run stays `pending`, nothing is shown |
| Deep link `repr://runr/report?e=<payload>` (`reprDeepLink`) | **only** on an explicit "Send to Repr" tap on Run detail, while flock-link cannot deliver | `Linking.openURL` resolved: `delivered`. Repr dedupes a re-send |
| `nullTransport` | what `getTransport()` returns where the flock-link module is absent (web, tests) | every run stays `pending` |

A run is never sent automatically by the deep link: switching apps behind the runner's back is not allowed. `encodeEvent`
drops the splits when an ultra's event is over the 8 KB link limit (Repr's session needs none of them). Debug-signed builds
have no Play certificate, so flock-link's one-time "Accept runs from this build?" appears in Repr on the first report;
that is expected.

## Nibbl as a second receiver

Nibbl (food) takes the same `runr.run.completed` event so its calorie target can grow on training days. It has its own state and its
own setting, and never waits for Repr.

- **State.** `run.nibbl_state` (migration 4): `none` → `pending` → `sent`, next to `report_state`. Existing runs stay `none`, so
  nothing old reaches Nibbl. A recorded run is saved `pending` for Nibbl when "Send runs to Nibbl" is on.
- **Setting.** `reportToNibbl`, default on, shown in You as "Send runs to Nibbl" under "Send runs to Repr". With it off, pending
  Nibbl runs stay pending and nothing is sent.
- **Pass.** `reportPendingNibbl` (`src/flock/outboxCore.ts`) runs with the Repr pass, on start, on Done and when the app comes to the
  front, under the same lock. Repr delivered and Nibbl not installed (or the other way round) are independent.
- **Transport.** flock-link only: `send('eu.gooseapps.flock.nibbl', event)`. There is no deep link for Nibbl. The package ids come
  from `FLOCK_PACKAGES` and the size limit is the kit's `MAX_EVENT_BYTES`.
- **The 3-day rule.** A pending Nibbl run whose `startedAt` is more than 3 days old becomes `none` without being sent: Nibbl
  ignores old runs. Repr has no such rule.
- **Trust.** Debug-signed builds have no Play certificate, so Nibbl shows its one-time "Accept training from this Runr?" sheet on
  the first run it receives.

## Not decided here

- Whether Repr shows the run as a normal session card or a run card using `run.splits`.
- Whether the coach may read `run.planned` versus the result (it is why the field is there).
- Deleting a run in Runr does not delete the Repr session (no `runr.run.deleted` event yet).
