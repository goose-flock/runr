// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { LocationAccess } from '../../run/permissions'
import { ensureRunPermissions, type StartDeps } from './startFlow'

function deps(o: { access: LocationAccess; afterRequest?: LocationAccess; notif?: boolean; notifAfterAsk?: boolean; asked?: boolean }) {
  const calls: string[] = []
  const kv = new Map<string, unknown>(o.asked ? [['ui.notifAsked', true]] : [])
  const d: StartDeps = {
    locationAccess: async () => {
      calls.push('locationAccess')
      return o.access
    },
    requestLocation: async () => {
      calls.push('requestLocation')
      return o.afterRequest ?? o.access
    },
    notificationsAllowed: async () => {
      calls.push('notificationsAllowed')
      return o.notif ?? false
    },
    requestNotifications: async () => {
      calls.push('requestNotifications')
      return o.notifAfterAsk ?? true
    },
    local: {
      get: async <T>(k: string, f: T) => (kv.has(k) ? (kv.get(k) as T) : f),
      set: async (k, v) => void kv.set(k, v),
    },
  }
  return { d, calls, kv }
}

describe('ensureRunPermissions', () => {
  it('first Start: location first, then notifications, in that order', async () => {
    const { d, calls } = deps({ access: 'undetermined', afterRequest: 'granted', notif: false, notifAfterAsk: true })
    expect(await ensureRunPermissions(d)).toEqual({ ok: true, notificationsDenied: false })
    expect(calls).toEqual(['locationAccess', 'requestLocation', 'notificationsAllowed', 'requestNotifications'])
  })
  it('already allowed: nothing is asked', async () => {
    const { d, calls } = deps({ access: 'granted', notif: true })
    expect(await ensureRunPermissions(d)).toEqual({ ok: true, notificationsDenied: false })
    expect(calls).toEqual(['locationAccess', 'notificationsAllowed'])
  })
  it('location refused: the run does not start and notifications are never asked', async () => {
    const { d, calls } = deps({ access: 'undetermined', afterRequest: 'denied' })
    expect(await ensureRunPermissions(d)).toEqual({ ok: false, access: 'denied' })
    expect(calls).not.toContain('requestNotifications')
  })
  it('"don\'t ask again" is blocked: the system is not asked again', async () => {
    const { d, calls } = deps({ access: 'blocked' })
    expect(await ensureRunPermissions(d)).toEqual({ ok: false, access: 'blocked' })
    expect(calls).toEqual(['locationAccess'])
  })
  it('a denied permission that can still be asked is asked again on the next Start', async () => {
    const { d, calls } = deps({ access: 'denied', afterRequest: 'granted', notif: true })
    expect(await ensureRunPermissions(d)).toEqual({ ok: true, notificationsDenied: false })
    expect(calls).toContain('requestLocation')
  })
  it('the phone\'s location switch off stops the start', async () => {
    const { d } = deps({ access: 'services_off' })
    expect(await ensureRunPermissions(d)).toEqual({ ok: false, access: 'services_off' })
  })
  it('notifications refused: the run still starts, with the quiet line', async () => {
    const { d } = deps({ access: 'granted', notif: false, notifAfterAsk: false })
    expect(await ensureRunPermissions(d)).toEqual({ ok: true, notificationsDenied: true })
  })
  it('notifications are asked once; later Starts do not ask again but say so', async () => {
    const first = deps({ access: 'granted', notif: false, notifAfterAsk: false })
    await ensureRunPermissions(first.d)
    expect(first.kv.get('ui.notifAsked')).toBe(true)
    const later = deps({ access: 'granted', notif: false, asked: true })
    expect(await ensureRunPermissions(later.d)).toEqual({ ok: true, notificationsDenied: true })
    expect(later.calls).not.toContain('requestNotifications')
  })
  it('the web starts without asking: Running says screen-off recording is Android only', async () => {
    const { d, calls } = deps({ access: 'unsupported' })
    expect(await ensureRunPermissions(d)).toEqual({ ok: true, notificationsDenied: false })
    expect(calls).toEqual(['locationAccess'])
  })
})
