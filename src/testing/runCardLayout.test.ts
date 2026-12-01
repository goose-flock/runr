// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * RemoteViews inflates only classes annotated @RemoteView; anything else (a plain <View> divider, a ConstraintLayout, a custom view) makes SystemUI
 * throw when it draws the notification, and for a foreground-service notification that kills the app (BadForegroundServiceNotificationException:
 * runr crashed at Start on the emulator with a <View> divider). This pins the run card layout to the allowed set.
 */
const ALLOWED = new Set([
  'LinearLayout', 'FrameLayout', 'RelativeLayout', 'GridLayout', 'TextView', 'Button', 'ImageView', 'ImageButton', 'ProgressBar',
  'Chronometer', 'TextClock', 'ViewStub',
])

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const layoutDir = join(root, 'modules', 'runr-run-card', 'android', 'src', 'main', 'res', 'layout')

describe('run card layout (RemoteViews-safe)', () => {
  const layouts = readdirSync(layoutDir).filter((f) => f.endsWith('.xml'))

  it('has the run card layouts: the full card and the one-row collapsed view', () => {
    expect(layouts).toContain('runr_card.xml')
    expect(layouts).toContain('runr_card_small.xml')
  })

  for (const file of layouts) {
    it(`${file} uses only RemoteViews-allowed classes`, () => {
      const xml = readFileSync(join(layoutDir, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
      const tags = [...xml.matchAll(/<([A-Za-z][\w.]*)[\s>/]/g)].map((m) => m[1])
      expect(tags.length).toBeGreaterThan(0)
      expect(tags.filter((t) => !ALLOWED.has(t))).toEqual([])
    })
  }
})
