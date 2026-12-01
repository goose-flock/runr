// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import * as TaskManager from 'expo-task-manager'
import { deliverBatch } from './batch'
import { RUN_TASK } from './constants'
import type { LocationLike } from './samples'
import './store' // registers the store's ingest with the batch registry, so a headless start reaches it

export { RUN_TASK }

/** The handler imports nothing from the UI: a batch goes to the single writer in src/run/store.ts. */
TaskManager.defineTask<{ locations?: LocationLike[] }>(RUN_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return
  await deliverBatch(data.locations)
})
