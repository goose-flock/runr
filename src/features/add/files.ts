// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Native file glue: the picker in. Kept thin; the work is in importFiles.ts and backup.ts. */
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import type { ImportFileInput } from './importFiles'

/** Let the person pick files and read them whole. Empty when cancelled. */
export async function pickFiles(o: { multiple: boolean; type?: string | string[] }): Promise<ImportFileInput[]> {
  const res = await DocumentPicker.getDocumentAsync({ type: o.type ?? '*/*', multiple: o.multiple, copyToCacheDirectory: true })
  if (res.canceled || !res.assets?.length) return []
  const out: ImportFileInput[] = []
  for (const a of res.assets) out.push({ name: a.name, bytes: new Uint8Array(await new File(a.uri).arrayBuffer()) })
  return out
}
