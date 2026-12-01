// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Every app is web-capable by construction: a native-only module may be imported only from a `*.native.ts(x)` file,
 * or, for the run-card module, from the `requireOptionalNativeModule` adapter src/run/card.ts. Everywhere else it would break
 * `expo export --platform web`.
 */
const NATIVE_ONLY = ['expo-location', 'expo-task-manager', 'expo-intent-launcher', 'expo-notifications', '@goose/flock-link']
const RUN_CARD_MODULE = /modules\/runr-run-card/
const ALLOWED_EXCEPTIONS = new Set(['src/run/card.ts'])

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'src')

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return files(p)
    return /\.(ts|tsx)$/.test(e.name) ? [p] : []
  })
}

/** Module specifiers a file imports, exports from, requires or dynamically imports. */
export function importedSpecifiers(code: string): string[] {
  const out: string[] = []
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g
  for (let m = re.exec(code); m; m = re.exec(code)) out.push(m[2])
  return out
}

describe('native-import guard', () => {
  it('finds the specifiers it is meant to find', () => {
    const code = `import * as L from 'expo-location'\nimport type { X } from "expo-task-manager"\nexport { y } from '@goose/flock-link'\nconst z = await import('expo-notifications')\nrequire('expo-intent-launcher')\nimport '../../modules/runr-run-card'`
    expect(importedSpecifiers(code)).toEqual(['expo-location', 'expo-task-manager', '@goose/flock-link', 'expo-notifications', 'expo-intent-launcher', '../../modules/runr-run-card'])
  })

  it('no native-only module is imported outside a *.native.ts file or the card adapter', () => {
    const violations: string[] = []
    for (const file of files(src)) {
      const rel = relative(root, file)
      if (basename(file) === 'native-guard.test.ts') continue
      const native = /\.native\.tsx?$/.test(file)
      for (const spec of importedSpecifiers(readFileSync(file, 'utf8'))) {
        const isNativeOnly = NATIVE_ONLY.some((m) => spec === m || spec.startsWith(`${m}/`))
        const isCardModule = RUN_CARD_MODULE.test(spec)
        if (!isNativeOnly && !isCardModule) continue
        if (native || ALLOWED_EXCEPTIONS.has(rel)) continue
        violations.push(`${rel} imports ${spec}`)
      }
    }
    expect(violations).toEqual([])
  })
})
