// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Web and tests: no OS task. The Android build resolves task.native.ts, which registers RUN_TASK at module scope.
// src/app/_layout.tsx imports '@/run/task' first so a headless start (the OS starts the app only for the task) registers it.
export { RUN_TASK } from './constants'
