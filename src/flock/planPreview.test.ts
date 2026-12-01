// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { runPlannedId, type RunPlannedEvent } from '@goose/flock-events'
import { planPreview } from './planPreview'

function ev(over: Partial<RunPlannedEvent> = {}): RunPlannedEvent {
  return {
    v: 1,
    type: 'repr.run.planned',
    id: runPlannedId('coach:2026-11-22'),
    source: 'repr',
    issuedAt: 1,
    ref: 'coach:2026-11-22',
    date: '2026-11-22',
    title: 'Easy run',
    reason: '  Easy the day before your long run.  ',
    plan: { kind: 'easy', distanceM: 5000 },
    ...over,
  }
}

describe('planPreview', () => {
  it('names the day, the distance and the reason', () => {
    const p = planPreview(ev(), 'km')
    expect(p).toEqual({ day: 'SUN 22 NOV', title: 'Easy 5 km', reason: 'Easy the day before your long run.' })
  })

  it('shows time when the plan has no distance, and no reason when there is none', () => {
    const p = planPreview(ev({ reason: undefined, plan: { kind: 'tempo', durationSec: 1500 } }), 'km')
    expect(p.title).toBe('Tempo 25 min')
    expect(p.reason).toBeNull()
  })

  it('uses miles when the runner does', () => {
    expect(planPreview(ev({ plan: { kind: 'long', distanceM: 16093.44 } }), 'mi').title).toBe('Long 10 mi')
  })
})
