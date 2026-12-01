// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The `@goose/flock-link` transport, without React Native or the native module (so vitest runs it; the module itself is handed in by
 * flockLinkNative.native.ts, the only file that imports the package). `send` calls Repr's provider `content://com.repr.app.flocklink`
 * and Repr stores the event while it is closed: nothing opens, nothing is shown.
 */
import type { RunCompletedEvent } from '@goose/flock-events'
import type { ReprTransport, TransportResult } from './outboxCore'

/** Repr's application id: the receiver (its provider authority is `${REPR_PACKAGE}.flocklink`). */
export const REPR_PACKAGE = 'com.repr.app'

/** The provider refuses an event over 64 KB; one over that goes without its splits instead of waiting forever. */
export const MAX_EVENT_BYTES = 64 * 1024

/** The part of `FlockLinkNative` this transport uses. */
export interface FlockLinkSender {
  send(packageName: string, eventJson: string): Promise<'delivered' | 'not_installed' | 'rejected'>
}

const byteLength = (s: string): number => new TextEncoder().encode(s).length

/** The event as JSON, smaller than the provider's limit when it can be (splits dropped); null when it cannot be. */
export function eventJson(event: RunCompletedEvent): string | null {
  try {
    const full = JSON.stringify(event)
    if (byteLength(full) <= MAX_EVENT_BYTES) return full
    const lean = JSON.stringify({ ...event, run: { ...event.run, splits: [] } })
    return byteLength(lean) <= MAX_EVENT_BYTES ? lean : null
  } catch {
    return null
  }
}

/**
 * flock-link as a `ReprTransport`: `delivered` = Repr's provider stored it (not yet read or trusted: Repr checks the sender when it next
 * starts or comes forward); `not_installed` / `rejected` pass through and leave the run `pending`; a throw is `error`. Null without the
 * native module (web, tests, a build without it): the caller falls back to `nullTransport` / the deep link.
 */
export function createFlockLinkTransport(native: FlockLinkSender | null, target: string = REPR_PACKAGE): ReprTransport | null {
  if (!native) return null
  return {
    async send(event): Promise<TransportResult> {
      const json = eventJson(event)
      if (json === null) return 'rejected'
      try {
        return await native.send(target, json)
      } catch {
        return 'error'
      }
    },
  }
}

/** Tries `primary`; anything but `delivered` goes to `fallback` (the "Send to Repr" tap: flock-link first, the deep link when it cannot deliver). */
export function withFallback(primary: ReprTransport | null, fallback: ReprTransport): ReprTransport {
  if (!primary) return fallback
  return {
    async send(event) {
      let first: TransportResult
      try {
        first = await primary.send(event)
      } catch {
        first = 'error'
      }
      return first === 'delivered' ? first : fallback.send(event)
    },
  }
}
