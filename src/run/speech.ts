// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import * as Speech from 'expo-speech'

/**
 * On-device text to speech, one utterance at a time. A cue that arrives while more than two are waiting is
 * dropped: a stale "one kilometre" read after the next kilometre is worse than silence. A speech failure never touches recording.
 */
const MAX_BEHIND = 2

let queue: string[] = []
let speaking = false

function next(): void {
  const text = queue.shift()
  if (text === undefined) {
    speaking = false
    return
  }
  speaking = true
  try {
    Speech.speak(text, { language: 'en', onDone: next, onStopped: next, onError: next })
  } catch {
    next()
  }
}

/** Queue a line. Returns false when it was dropped (the queue is more than two behind). */
export function say(text: string): boolean {
  if (queue.length >= MAX_BEHIND) return false
  queue.push(text)
  if (!speaking) next()
  return true
}

/** Drop everything waiting and cut off the current line (Mute voice, run over). */
export async function silence(): Promise<void> {
  queue = []
  speaking = false
  try {
    await Speech.stop()
  } catch {
    /* nothing was speaking */
  }
}
