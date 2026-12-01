// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openMemoryDb } from '../testDb'
import { createRepos } from '../repo'
import type { Trace } from '../../testing/traces'
import { runTrace } from '../../testing/helpers'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures')

export async function setup(start = 1_700_000_000_000) {
  const db = await openMemoryDb()
  let t = start
  const now = () => (t += 1000)
  const repos = createRepos(db, { now })
  return { db, repos, now, t0: start }
}

export const fixture = (name: string): Trace => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as Trace
export const finishedFixture = (name: string) => runTrace(fixture(name)).finished
