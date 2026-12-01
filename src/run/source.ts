// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Where fixes come from. `nativeSource.native.ts` is expo-location + TaskManager (Android);
 * `fake.ts` replays a fixture or a `Sample[]` for tests and the dev row; `nativeSource.ts` is the web stub. Fixes reach the
 * store through `deliverBatch` (src/run/batch.ts), never through this interface, so a headless task needs no screen.
 * A web source can be added later without touching the store.
 */
export interface SourceStartOptions {
  /** Foreground-service notification text. */
  title: string
  body: string
  /** Notification colour, runr's Air. */
  color: string
}

export interface LocationSource {
  start(opts: SourceStartOptions): Promise<void>
  stop(): Promise<void>
  isRunning(): Promise<boolean>
  /** Restart delivery with the same state after "Location stopped delivering". */
  restart(opts: SourceStartOptions): Promise<void>
}
