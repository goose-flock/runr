// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Web: download the text as a file through a Blob link. */
export async function shareFile(name: string, mime: string, text: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}
