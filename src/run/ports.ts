// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What the run store needs from the outside world, as one injectable object. The store and the controller import only this
 * file and pure modules, never expo-location, the card module or expo-speech, so vitest on Node can drive the whole pipeline with fakes
 * (src/run/pipeline.test.ts). src/run/wire.ts installs the real ports; a headless start loads it from the entry file (index.ts).
 */
import { deviceTzOffsetMin } from '../lib/format'
import type { Repos } from '../data/repo'
import type { CardAction, RunCardShow, RunCardUpdate } from './card'
import type { LocationSource } from './source'

export interface CardPort {
  show(o: RunCardShow): void
  update(o: RunCardUpdate): void
  hide(): void
  drainActions(): CardAction[]
  setCpuAwake(on: boolean): void
}

export interface Ports {
  /** The repositories (opens the database on first use; a headless start has no screen to do it). */
  getRepos(): Promise<Repos>
  source: LocationSource
  card: CardPort
  /** Speak a line (already filtered by mute and mode). */
  say(text: string): void
  /** Cut off everything being said. */
  silence(): void
  now(): number
  /** Minutes east of UTC. */
  tzOffsetMin(): number
  /** Is the phone's location switch on? */
  servicesEnabled(): Promise<boolean>
  /** Run `fn` every `ms` until the returned function is called. */
  every(fn: () => void, ms: number): () => void
  /** A heavy haptic, for the rare moment the store wants one (never needed to record). */
  haptic?(): void
}

const noop = (): void => {}

/** Defaults: inert. Real ones come from wire.ts; tests install fakes. */
export const ports: Ports = {
  getRepos: async () => {
    throw new Error('run ports are not wired (src/run/wire.ts)')
  },
  source: {
    async start() {},
    async restart() {},
    async stop() {},
    async isRunning() {
      return false
    },
  },
  card: { show: noop, update: noop, hide: noop, drainActions: () => [], setCpuAwake: noop },
  say: noop,
  silence: noop,
  now: () => Date.now(),
  tzOffsetMin: () => deviceTzOffsetMin(),
  servicesEnabled: async () => true,
  every: (fn, ms) => {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/** Install (some of) the ports. */
export function setPorts(p: Partial<Ports>): void {
  Object.assign(ports, p)
}
