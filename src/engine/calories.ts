// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** MET-based calorie estimate, ported from the earlier Runr app. */
export const DEFAULT_WEIGHT_KG = 70

export function resolveWeight(weightKg: number | null | undefined): { weightKg: number; usedDefault: boolean } {
  if (weightKg == null || !Number.isFinite(weightKg) || weightKg <= 0) return { weightKg: DEFAULT_WEIGHT_KG, usedDefault: true }
  return { weightKg, usedDefault: false }
}

function metForSpeedKph(kph: number): number {
  if (kph <= 8) return 8.3
  if (kph < 8.8) return 9
  if (kph < 9.8) return 9.8
  if (kph < 10.9) return 10.5
  if (kph < 11.7) return 11
  if (kph < 12.5) return 11.5
  if (kph < 13.4) return 11.8
  return 12.3
}

export function estimateCaloriesKcal(distanceM: number, movingMs: number, weightKg: number): number | null {
  if (![distanceM, movingMs, weightKg].every(Number.isFinite) || distanceM <= 0 || movingMs <= 0 || weightKg <= 0) return null
  const hours = movingMs / 3_600_000
  return Math.round(metForSpeedKph(distanceM / 1000 / hours) * weightKg * hours)
}
