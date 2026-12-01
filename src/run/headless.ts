// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Everything a headless start needs, loaded before the router: the OS task is registered at module scope (a task defined later is not found
 * when the OS starts the app only for a location batch), and the store's real ports are installed. Imported first by the entry file (index.ts).
 */
import './wire'
import './task'
