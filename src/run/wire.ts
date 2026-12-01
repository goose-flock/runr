// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The real ports: expo-location's source, the run card module, expo-speech, the shared database. Imported by the entry (index.ts) so a headless
 * start (the OS starts the app only for the location task) has them, and by src/app/_layout.tsx. Importing this file twice is harmless.
 */
import { bootstrapData } from '../data/boot'
import { card } from './card'
import { nativeSource } from './nativeSource'
import { locationAccess } from './permissions'
import { setPorts } from './ports'
import { say, silence } from './speech'

setPorts({
  getRepos: async () => (await bootstrapData()).repos,
  source: nativeSource,
  card,
  say: (text) => void say(text),
  silence: () => void silence(),
  servicesEnabled: async () => (await locationAccess()) !== 'services_off',
})
