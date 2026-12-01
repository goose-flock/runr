# The engine

`src/engine/` is the run recorder as pure functions: one reducer plus post-run analysis, with no I/O, no clock reads
and no React. It descends from the GPS code of an earlier Runr app. The Expo app is a thin shell that feeds it location
fixes and user taps.

## Shape

```ts
let s = createRecorder({ splitDistanceM: 1000 })            // or 1609.344 for miles
s = reduce(s, { type: 'start', at })                        // idle -> locking
s = reduce(s, { type: 'sample', sample })                   // locking -> running -> paused -> running ...
s = reduce(s, { type: 'lap', at })
s = reduce(s, { type: 'pause', at }); s = reduce(s, { type: 'resume', at })
s = reduce(s, { type: 'finish', at })
liveStats(s, now)                                           // what the screen shows
const { summary, splits, track } = summarize(s, { weightKg })
```

`RecorderState` is plain JSON (no Dates, no classes, no functions), so a checkpoint is `JSON.stringify(state)` and a
resumed run equals the uninterrupted one (tested). `replay(samples, config)` runs a whole trace.

A `Sample` is one OS fix: `timestamp, lat, lon, accuracy, altitude, speed, heartRate?, cadence?`. A `TrackPoint` is a
kept, smoothed, roughly-1-per-second point carrying the run totals at that instant (`distanceM`, `movingMs`, `seg`),
which is what splits, best efforts, bands and drift read.

## What is in it

| File | What it does |
| --- | --- |
| `geo.ts` | haversine, destination, bearing |
| `filter.ts` | the fix filter: accuracy over 40 m or 0, stale, stationary wobble (both speeds < 0.75 m/s and a short step), 3-5 m raw duplicate floor, speed over 12 m/s; adaptive 2-10 m minimum step |
| `recorder.ts` | the reducer: phases idle / locking / running / paused / finished; distance anchor with the adaptive minimum step, 1-per-second track decimation keeping the freshest point, 30 s pace window, reject counts, auto-pause, per-km or per-mile splits interpolated to the boundary, manual laps. Finishing while locking records a zero-length run |
| `elevation.ts` | elevation gain and loss with a 5 m hysteresis |
| `lock.ts` | start-up lock: 3 consecutive fixes of 20 m or better within max(15 m, 1.5 x accuracy) of each other; 90 s fallback at 35 m |
| `summary.ts` | the run summary, splits and track |
| `calories.ts` | MET by speed, default 70 kg flagged |
| `cadence.ts` | accelerometer step counter |
| `vehicle.ts` | vehicle detector: 25 km/h for 30 s |
| `paceAlert.ts` | target-pace alert: 10 % band, 15 s sustain |
| `analysis.ts` | best efforts (a sliding window over the track: fastest 1 km, 1 mile, 3, 5, 10 km, half, marathon inside any run), split trend and consistency, cardiac drift, terrain class, movement bands (walk < 6.5 km/h, jog < 9.5, run; median-of-7 leg smoothing; micro-segment merge) |
| `readiness.ts` | this week against the four before, `recover` after a hard run, Monday weeks in the device zone |
| `src/import/` | see below |
| `src/data/repo/shoe.ts` | shoe mileage in SQL |

Not in the engine (UI or platform, belongs to the app): audio cue scheduling, map or route rendering, onboarding.

## Design notes: where the engine deliberately differs from the earlier app, and why

1. **Auto-pause sees every sample and is back-dated.** In the earlier app the 5 s timer ran off the *accumulator's* pace window,
   which is only fed by accepted fixes; a standing runner produces none (they are `duplicate` rejects), so the window goes stale rather than slow. The engine judges motion on every fix of usable accuracy (Doppler speed, else displacement over
   3-6 s minus GPS noise), declares the pause 5 s after the stop but dates it to the stop, and trims the wobble
   recorded in between. Six red lights no longer add ~30 s of "moving" time. A manual pause never auto-resumes.
2. **Silence is classified.** More than 15 s with no sample at all is a stop if the runner is where they were
   (phone dozed, watch paused: counted as paused, new segment) and a dropout if they moved (tunnel: straight line
   bridged, reported as a `Gap`). The earlier app had no rule and credited the silence as running time.
3. **Position smoothing before distance.** The earlier app summed filtered fixes with no smoothing. On the synthetic steady run
   (3 m/s, clear sky) the raw polyline is +14.6 % (5729 m for 5000 m) and the earlier filter and anchor rule leave +9 %. The engine runs an accuracy-weighted alpha-beta filter per axis
   (alpha 0.5 for a 4 m fix down to 0.15 for a 13 m fix, critically damped beta). It has no lag at constant speed, so
   a stop does not swallow the last 20 m; a plain exponential average did (it lags behind the runner, so stops swallowed the tail: -11.6 % on the city trace) and was dropped.
   Off for imports.
4. **Median-of-5 before the 5 m elevation hysteresis.** On a 5 km hilly synthetic run with 1.5 m altitude noise the
   truth is 20 m of climb: raw hysteresis said 106, median-of-3 said 34, median-of-5 says 21.
5. **Track points keep cumulative distance and moving time.** The earlier app re-derived distance in each analysis by summing
   haversine over the stored route, which can disagree with the headline distance. The analyses here read the same numbers.
6. **Imports go through the same engine** (no lock, no accuracy to judge, no smoothing, longer silence threshold for
   10-30 s smart-recording files) and header totals from TCX/FIT win over the derived ones, with the engine's own
   distance kept in `summary.declared.engineDistanceM`.

## Validation on the synthetic traces

`fixtures/*.json` are seeded synthetic traces (`src/testing/traces.ts`; `npm run fixtures` regenerates, a test fails if
they drift). **They are not recordings**: each starts in open sea off the coast of West Africa, so none follows a real route, and no
recorded GPS data is stored in this repository. The noise model: AR(1) position error (rho 0.8, sigma = accuracy / 2.5), Doppler good to 0.15 m/s, altitude noise 1.5 m.

| Trace | Distance vs truth | Moving time vs truth | Other |
| --- | --- | --- | --- |
| steady-5k (5:30/km, strap) | +1.6 % (5080 / 5000 m) | +3 s | climb 21 m vs 20 m; heart-rate drift flagged |
| stop-and-go-city (9-12 m GPS, 6 lights) | +6.9 % | +9 s | 6 auto-pauses, paused 156 s vs 160 s standing |
| gps-dropout (40 s outage, 20 s wild fixes, 200 m spike) | +1.3 % | +1 s | 1 gap bridged, 20 low-accuracy and the spike rejected |
| tunnel (100 s, no Doppler) | +1.8 % | +1 s | 1 gap of ~300 m bridged, not a pause |
| phone-sleeps (5 min silence at a fountain) | +1.5 % | 0 s | 1 pause of 301 s |
| intervals (6 x 400 m / 200 m, laps pressed) | +1.6 % | +1 s | 13 laps: warm-up within 3 %, reps within 4 %, jogs within 8 % of 1296/400/200 m |

The city trace is deliberately nasty (noise sigma ~4 m around buildings); +7 % there is a known weakness, not a
claim. Validation on real devices is still to do.

## Tuning knobs

All in `RecorderConfig` (`recorder.ts`), all defaulted to the values above: `pauseSpeedMps` 0.5 (the earlier app: 0.28),
`pauseHoldMs` 5000, `resumeSpeedMps` 1.11, `resumeSamples` 2, `silenceMs` 15000, `gapMs` 10000, `trackBucketMs` 1000,
`minPartialSplitM` 100, `smoothing` true, plus `filter` and `lock` options from `filter.ts` / `lock.ts`.
`pauseSpeedMps` is 0.5 rather than the earlier app's 0.28 m/s because Doppler noise while standing in a city reads 0.1-0.3 and
displacement noise adds more; it is the first number to retune from real data.

## Import

`src/import/`: `parseGpx`, `parseTcx` (every running activity in the file, per-foot cadence doubled), `parseFit`,
`parseActivities(name, bytes)` (sniffs content before the extension), `activityToFinished`, `importKey`, and
`exportGpx` (GPX 1.1, Garmin TrackPointExtension for HR and cadence, one `trkseg` per segment).

- **FIT is supported, with no dependency.** Records (20) and sessions (18) only; little and big endian, compressed
  timestamps, developer fields skipped by size, CRC checked (mismatch is a warning), chained files, every read
  bounds-checked, message count capped. Tested against a FIT writer built from the SDK's layout
  (`src/testing/fit-writer.ts`). No file from a real watch has been tried yet.
- The XML reader has no DTD or entity expansion (a billion-laughs file is inert), caps depth at 64 and size at 64 MB.
- Treadmill files (no positions, but distance and time) become track-less runs with those totals.
- Sports other than running are refused with a clear message.
