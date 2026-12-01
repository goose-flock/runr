// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The committed fixtures under fixtures/ must equal what src/testing/traces.ts generates (so they cannot drift
 * silently). Regenerate with `npm run fixtures`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { exportGpx } from '../import/gpx'
import { replay, summarize } from '../engine'
import { generateAll } from './traces'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures')
const write = process.env.FIXTURES_WRITE === '1'

describe('fixtures', () => {
  const all = generateAll()
  it('has the six scenarios', () => {
    expect(Object.keys(all).sort()).toEqual(['gps-dropout', 'intervals', 'phone-sleeps', 'steady-5k', 'stop-and-go-city', 'tunnel'])
  })
  for (const [name, trace] of Object.entries(all)) {
    it(`${name}.json matches the generator`, () => {
      const file = join(root, `${name}.json`)
      const json = JSON.stringify(trace)
      if (write) {
        mkdirSync(root, { recursive: true })
        writeFileSync(file, json + '\n')
      }
      expect(existsSync(file)).toBe(true)
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(json))
    })
  }
  it('steady-5k.gpx matches the exporter', () => {
    const t = all['steady-5k']
    const run = summarize(replay(t.samples))
    const gpx = exportGpx({ name: 'steady-5k', startedAt: t.startAt, track: run.track })
    const file = join(root, 'steady-5k.gpx')
    if (write) writeFileSync(file, gpx)
    expect(readFileSync(file, 'utf8')).toBe(gpx)
  })
})
