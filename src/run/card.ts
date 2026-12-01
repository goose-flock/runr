// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Adapter over modules/runr-run-card. The only file outside `*.native.ts` that may import the module: it goes
 * through `requireOptionalNativeModule`, so every call is a no-op where the module is absent (web, tests, an older build).
 * A card that fails never blocks recording.
 */
import { nativeRunCard, type CardAction, type RunCardShow, type RunCardUpdate } from '../../modules/runr-run-card'

export type { CardAction, RunCardShow, RunCardUpdate }

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch {
    return fallback
  }
}

export const card = {
  available: nativeRunCard !== null,
  show(o: RunCardShow): void {
    safe(() => nativeRunCard?.show(o), undefined)
  },
  update(o: RunCardUpdate): void {
    safe(() => nativeRunCard?.update(o), undefined)
  },
  hide(): void {
    safe(() => nativeRunCard?.hide(), undefined)
  },
  drainActions(): CardAction[] {
    return safe(() => nativeRunCard?.drainActions() ?? [], [])
  },
  setCpuAwake(on: boolean): void {
    safe(() => nativeRunCard?.setCpuAwake(on), undefined)
  },
  isIgnoringBatteryOptimizations(): boolean {
    return safe(() => nativeRunCard?.isIgnoringBatteryOptimizations() ?? true, true)
  },
  /** Taps while JS listens (the app is in front); the task drains the queue otherwise. */
  onAction(fn: (a: CardAction) => void): () => void {
    const sub = safe(() => nativeRunCard?.addListener('action', fn), undefined)
    return () => safe(() => sub?.remove(), undefined)
  },
}
