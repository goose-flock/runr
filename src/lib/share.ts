// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

/** Hand a text file to the phone's share sheet (GPX export, backup): written to the cache, then `expo-sharing`. Web: share.web.ts downloads a Blob. */
export async function shareFile(name: string, mime: string, text: string): Promise<void> {
  const safe = name.replace(/[^A-Za-z0-9._-]+/g, '-')
  const file = new File(Paths.cache, safe)
  file.create({ overwrite: true })
  file.write(text)
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device')
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: 'Share from Runr', UTI: mime === 'application/json' ? 'public.json' : 'public.xml' })
}
