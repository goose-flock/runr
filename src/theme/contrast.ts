// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The kit's third ink (small grey labels) is about 3.7:1 on black and 3.1:1 on paper. Runr's labels are small, so it lifts that one ink to 4.5:1
 * (WCAG AA) for its own screens. The palettes are the shared kit objects; this only changes the two `ink3` strings, once, before anything renders.
 */
import { darkPalette, lightPalette } from '@goose/tokens'

export const INK3_DARK = 'rgba(255,255,255,0.47)'
export const INK3_LIGHT = 'rgba(8,8,8,0.60)'

type Rgb = [number, number, number]

/** WCAG contrast ratio of an `rgba()` ink laid on an opaque `#rrggbb` ground. */
export function contrastOn(ink: string, ground: string): number {
  const m = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(ink)
  if (!m) throw new Error(`not an rgba colour: ${ink}`)
  const g: Rgb = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16)) as Rgb
  const a = Number(m[4])
  const mixed = [1, 2, 3].map((i, k) => Number(m[i]) * a + g[k] * (1 - a)) as Rgb
  const lum = (c: Rgb) => {
    const [r, gg, b] = c.map((v) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * gg + 0.0722 * b
  }
  const l1 = lum(mixed)
  const l2 = lum(g)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

let applied = false
export function applyContrast(): void {
  if (applied) return
  applied = true
  darkPalette.ink3 = INK3_DARK
  lightPalette.ink3 = INK3_LIGHT
}
