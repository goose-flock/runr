// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { darkPalette, lightPalette, type Palette } from '@goose/tokens'

type Rgb = [number, number, number]

/** WCAG contrast of an `rgba()` ink laid on an opaque `#rrggbb` ground. */
function contrast(ink: string, ground: string): number {
  const m = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(ink)
  if (!m) throw new Error(`not an rgba colour: ${ink}`)
  const g = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16)) as Rgb
  const a = Number(m[4])
  const mixed = [1, 2, 3].map((i, k) => Number(m[i]) * a + g[k]! * (1 - a)) as Rgb
  const lum = (c: Rgb) => {
    const [r, gg, b] = c.map((v) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }) as Rgb
    return 0.2126 * r + 0.7152 * gg + 0.0722 * b
  }
  const [l1, l2] = [lum(mixed), lum(g)]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

// Runr no longer lifts the muted ink itself: the vendored kit (@goose/tokens 0.1.5 and later) carries it. This fails if the kit is moved back to a build without it.
describe('the kit muted ink', () => {
  for (const p of [darkPalette, lightPalette] as Palette[]) {
    it(`${p.name}: ink3 is at least 4.5:1 on ground, raise and sheet`, () => {
      for (const g of [p.ground, p.raise, p.sheet]) expect(contrast(p.ink3, g), `${p.name} on ${g}`).toBeGreaterThanOrEqual(4.5)
    })
  }
})
