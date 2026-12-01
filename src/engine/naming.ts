// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Default run name from the local time of day ("Morning run"). English only until the app has i18n. */
export function defaultRunName(startedAt: number, tzOffsetMin = 0): string {
  const hour = new Date(startedAt + tzOffsetMin * 60_000).getUTCHours()
  const part = hour >= 5 && hour < 12 ? 'Morning' : hour >= 12 && hour < 17 ? 'Afternoon' : hour >= 17 && hour < 22 ? 'Evening' : 'Night'
  return `${part} run`
}
