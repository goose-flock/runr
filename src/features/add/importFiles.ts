// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Import GPX, TCX and FIT files. The parsers are the engine's own (src/import); this only loops, dedupes and words the result. */
import type { Repos } from '../../data/repo'
import { activityToFinished, importKey, ImportError, parseActivities } from '../../import'

export interface ImportFileInput {
  name: string
  bytes: Uint8Array
}

export interface ImportReport {
  imported: number
  duplicates: number
  /** One line per file that could not be imported. */
  errors: string[]
}

/** Sports a GPX file can say that are not running. The TCX and FIT parsers already refuse theirs. */
const NOT_RUNNING = /bik|cycl|ride|swim|row|ski|skat|paddl|kayak|climb|hik|walk|drive|sail|surf/i

export function notRunning(sport: string | null | undefined): string | null {
  return sport && NOT_RUNNING.test(sport) ? sport.toLowerCase() : null
}

export async function importFiles(repos: Repos, files: ImportFileInput[], opts: { weightKg?: number | null; splitDistanceM?: number } = {}): Promise<ImportReport> {
  const report: ImportReport = { imported: 0, duplicates: 0, errors: [] }
  for (const f of files) {
    const say = (msg: string) => report.errors.push(files.length > 1 ? `${f.name}: ${msg}` : msg)
    try {
      for (const a of parseActivities(f.name, f.bytes)) {
        const bad = notRunning(a.sport)
        if (bad) {
          say(`Not a running activity: ${bad}`)
          continue
        }
        const finished = activityToFinished(a, opts)
        const { created } = await repos.runs.create({ source: a.format, externalId: importKey(a, finished), finished, name: a.name?.trim().slice(0, 60) || null })
        if (created) report.imported++
        else report.duplicates++
      }
    } catch (e) {
      say(e instanceof ImportError ? e.message : "This file couldn't be read")
    }
  }
  return report
}

/** "3 runs imported, 1 was already here." Empty when nothing was imported or found (only errors are shown then). */
export function importSummary(r: Pick<ImportReport, 'imported' | 'duplicates'>): string {
  if (r.imported === 0 && r.duplicates === 0) return ''
  const a = `${r.imported} ${r.imported === 1 ? 'run' : 'runs'} imported`
  return r.duplicates ? `${a}, ${r.duplicates} ${r.duplicates === 1 ? 'was' : 'were'} already here.` : `${a}.`
}
