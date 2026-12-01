# Runr

Runr is a running app of The Goose Flock, for Android. It records a run with GPS, keeps your history and your shoes, and shows your week. It runs on the phone and works offline. It hands finished runs to Repr and receives planned runs from it.

## Status

In development. Android first. Package `eu.gooseapps.flock.runr`. Official builds: not published yet.

## Build from source

Requirements: Node.js 22.18 or newer (the tests use `node:sqlite`), npm, and for Android builds a JDK and the Android SDK.

```sh
npm ci
npx expo run:android      # debug build on a connected device or emulator
npm test                  # unit tests (vitest)
npm run typecheck
npm run lint
```

`npm run build:apk` builds a standalone release-variant APK signed with the debug keystore. It reads `JAVA_HOME` and `ANDROID_HOME` from the environment and stops with a message if either is unset. `versionCode` is a manual integer in `app.json`.

## Layout

`src/engine` is the run recorder as pure functions (fix filter, auto-pause, splits, laps, elevation, summary, best efforts, readiness, track codec), `src/import` reads GPX, TCX and FIT files and writes GPX, `src/data` is the SQLite data layer, `src/run` the recording pipeline (single writer, controller, location source, cues, lock-screen card adapter), `src/flock` the exchange with Repr, `src/app` the screens (Expo Router) and `src/features` their parts. `modules/runr-run-card` is a local native module for the lock-screen card, `vendor/goose` holds the Goose Flock packages Runr depends on, `fixtures` and `src/testing` hold the synthetic GPS traces and their generator, and `scripts` the build tool.

More in `docs/`: [engine](docs/engine.md), [data layer](docs/README-data.md), [recording in the background](docs/recording.md), [Repr exchange](docs/flock-events.md), [HTTP contract](docs/api.md).

## Privacy

Your runs, routes, shoes and settings are stored on the phone, in a local database. Runr has no account and makes no network requests. The routes you record are not sent anywhere. If Repr is installed on the same phone and "Send runs to Repr" is on (the default), Runr hands each finished run to Repr on the device: start time, distance, time, pace, splits, elevation, average heart rate, calories, effort and feel, the name and notes you gave it and the plan it followed, with no coordinates. You can switch it off in You. A GPX file or a backup leaves the phone only when you share it.

## Contributing

See the [contributing guide](https://github.com/goose-flock/.github/blob/main/CONTRIBUTING.md). Contributions are accepted under a [contributor licence agreement](https://github.com/goose-flock/.github/blob/main/CLA.md).

## Licence

Runr is free software, licensed under the [GNU Affero General Public License version 3 only](LICENSE) (`AGPL-3.0-only`). Copyright (C) 2026 Goose Data SRL.

An [additional permission](ADDITIONAL-PERMISSION.md) allows the app to be combined with Google Play client libraries, such as the Play Billing Library; you may remove it from copies you distribute.

The name Runr, The Goose Flock name, the Goose Flock logo and the app icon belong to Goose Data SRL and are not covered by the licence: forks must use their own name, icon and package id ([TRADEMARKS.md](https://github.com/goose-flock/.github/blob/main/TRADEMARKS.md)).

Data files, fonts and third-party material have their own licences, and the documentation is CC BY 4.0 except the names, the Goose Flock logo, app icons, splash art and screenshots showing them, which are not licensed (TRADEMARKS.md): see [docs/licences.md](docs/licences.md).

Self-built and forked builds: community support only.
