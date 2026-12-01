# Recording a run with the screen off

How Runr keeps recording when the screen is off, derived from `src/run/`, `modules/runr-run-card/` and `app.json`.

## Pipeline

```
 Android location provider --> expo-location foreground service --> TaskManager task (JS)
                                    (type: location, notification)          |
                                                                            v
                                 reduce(state, { type: 'sample' }) for each fix, in timestamp order
                                                                            |
                                        checkpoint to the `recording` row <-+
                                        UI (when visible) reads the same in-memory state
```

- **One task, defined at module scope** of the app entry (`src/run/task.native.ts`), because the OS can start the JavaScript runtime headless to deliver fixes. The handler imports nothing from the UI; a batch goes to the single writer in `src/run/store.ts`.
- **Start** uses `Location.startLocationUpdatesAsync` with `BestForNavigation`, a 1 s interval, no distance interval (the engine's filter wants the stationary fixes too) and a foreground service whose notification is the run card. `killServiceOnDestroy` is false, so swiping the app from recents does not end the run.
- **The store owns the `RecorderState`.** It sorts each batch by timestamp (batches can arrive late), reduces it, and writes a checkpoint at most every 5 s and at once on every pause, resume, lap, skip and finish. The state is plain JSON.
- **User actions** (pause, lap, finish) are events stamped with `Date.now()`; fixes use their own timestamp, never the delivery time, so a late batch does not stretch moving time.
- **After a kill.** On launch the controller looks for a stored recording. If the service is still alive the UI attaches to it. If the process died, home offers to resume or finish; the gap since the last checkpoint is handled by the engine's silence rule ([engine.md](engine.md)).

## Permissions

Runr asks for location "while using the app" and, on Android 13 and newer, notifications, once, at the first Start. It never asks for background location: `ACCESS_BACKGROUND_LOCATION` is listed in `blockedPermissions` in `app.json`, along with Bluetooth, microphone, camera, storage and overlay permissions. A run is always started by the person with the app in front. `modules/runr-run-card` adds `WAKE_LOCK` for a partial wake lock that lasts while a run records (a developer setting in You turns it off).

## Battery

Some phone makers put apps to sleep during long runs. On Samsung phones Runr shows a battery row on home and in You that opens the battery settings page, never the system request dialog.

## Open points

This has not been validated on real long runs on several devices yet: foreground-service survival after "swipe from recents", location delivery with the screen off for 45 minutes or more, and how vendor battery managers behave.
