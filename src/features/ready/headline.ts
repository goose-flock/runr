// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Word headline metrics (the word headline), pure so the numbers are tested.

/** The word headline: ExtraCondensed SemiBold at 56 px. */
export const HEADLINE_PX = 56
/** The steps a headline drops through when it is long or the system font is large (56 → 48 → 40; the last step wraps to two lines). */
export const headlineSteps = (px: number): number[] => [px, Math.round(px * 0.857), Math.round(px * 0.714)]
/** Line height of a word headline, in em. Words have descenders (g, p, y): the numerals' 0.95 em line cuts them flat on Android. */
export const HEADLINE_LINE_EM = 1.16
