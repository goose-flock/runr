// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Sample } from '../engine/types'
import { deliverBatch } from './batch'
import type { LocationSource, SourceStartOptions } from './source'

/**
 * A scripted source for tests: hands out the given samples in batches through
 * `deliverBatch`. Nothing is delivered until `emit` / `emitAll` is called, so a test controls the clock.
 */
export function createFakeSource(samples: readonly Sample[], batchSize = 1): LocationSource & { emit(n?: number): Promise<number>; emitAll(): Promise<void>; remaining(): number } {
  let at = 0
  let running = false
  const toLike = (s: Sample) => ({
    timestamp: s.timestamp,
    coords: { latitude: s.lat, longitude: s.lon, accuracy: s.accuracy, altitude: s.altitude, speed: s.speed },
  })
  const source = {
    async start(_opts: SourceStartOptions) {
      running = true
    },
    async restart(_opts: SourceStartOptions) {
      running = true
    },
    async stop() {
      running = false
    },
    async isRunning() {
      return running
    },
    /** Deliver the next batch of up to `n` samples (default the batch size); returns how many were delivered. */
    async emit(n = batchSize) {
      if (!running) return 0
      const batch = samples.slice(at, at + n)
      at += batch.length
      if (batch.length) await deliverBatch(batch.map(toLike))
      return batch.length
    },
    async emitAll() {
      while ((await source.emit()) > 0) {
        /* keep going */
      }
    },
    remaining: () => samples.length - at,
  }
  return source
}
