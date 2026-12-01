// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { LocationLike } from './samples'

/**
 * Where location batches go. The OS task (src/run/task.native.ts) calls `deliverBatch` for every batch; the
 * store registers its `ingest` at module scope, so a headless start (the OS starts the app only for the task) reaches it too.
 * A fake source calls the same registry in tests.
 */
export type BatchHandler = (batch: readonly LocationLike[]) => void | Promise<void>

let handler: BatchHandler | null = null

export function setBatchHandler(fn: BatchHandler | null): void {
  handler = fn
}

export async function deliverBatch(batch: readonly LocationLike[]): Promise<void> {
  if (handler) await handler(batch)
}
