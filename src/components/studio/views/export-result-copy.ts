/**
 * Completion copy derived from the real export result (Issue #1449).
 *
 * The rule this module exists to enforce: an artifact that skipped records must
 * never look like a complete success. The level, the title and every clause come
 * from `ExportResult`, so a lossy export cannot reuse the "downloaded" headline
 * and a whole-workspace export keeps the copy it always had.
 */
import { toast } from 'sonner'
import { translate } from '@/lib/i18n/messages/export'
import type { ExportResult } from './export-result'

/** Severity of the completion message. */
export type ExportOutcomeLevel = 'success' | 'warning' | 'error'

/** The localized message pair shown for one export outcome. */
export interface ExportOutcomeCopy {
  level: ExportOutcomeLevel
  title: string
  description: string
}

/** Per-format labels a handler already owns. */
export interface ExportResultLabels {
  /** Success headline for a complete export of this format. */
  title: string
  /** Success body for a complete export of this format. */
  body: string
}

/** Builds the one clause per skip cause, so every cause is named. */
const skipClauses = (result: ExportResult): string => {
  const clauses: string[] = []
  if (result.missingRecordIds.length > 0) {
    clauses.push(translate('export.result.missingClause', String(result.missingRecordIds.length)))
  }
  if (result.removedLinks > 0) {
    clauses.push(translate('export.result.removedLinksClause', String(result.removedLinks)))
  }
  return clauses.join('; ')
}

/**
 * Describes one completed export.
 *
 * @param result - What the artifact actually contains.
 * @param labels - The format's own success copy.
 * @returns The level and localized copy; a lossy result always warns.
 */
export const describeExportResult = (
  result: ExportResult,
  labels: ExportResultLabels,
): ExportOutcomeCopy => {
  const skipped = result.missingRecordIds.length + result.removedLinks
  if (skipped > 0) {
    return {
      level: 'warning',
      title: translate(
        'export.result.partial',
        String(result.included.entities),
        String(result.totalEntities),
        String(skipped),
      ),
      description: translate('export.result.partialBody', skipClauses(result)),
    }
  }
  if (result.scopeKind === 'workspace') {
    // The full backup's copy is deliberately untouched by this feature.
    return { level: 'success', title: labels.title, description: labels.body }
  }
  const lines = [
    labels.body,
    translate('export.result.scopeLine', String(result.included.entities), String(result.totalEntities)),
  ]
  if (result.stubLinks > 0) lines.push(translate('export.result.stubLine', String(result.stubLinks)))
  return { level: 'success', title: labels.title, description: lines.join(' ') }
}

/** The copy for a refused export: an empty scope never exports the workspace. */
export const describeEmptyScope = (): ExportOutcomeCopy => ({
  level: 'error',
  title: translate('export.result.empty'),
  description: translate('export.result.emptyBody'),
})

/**
 * Shows one outcome: a screen-reader announcement plus the matching toast
 * severity. A warning is a warning because the file is not what was asked for.
 *
 * @param copy - The localized outcome.
 * @param announce - Announcer sink mounted at the app root.
 */
export const reportExportOutcome = (
  copy: ExportOutcomeCopy,
  announce: (message: string) => void,
): void => {
  announce(`${copy.title} — ${copy.description}`)
  if (copy.level === 'success') toast.success(copy.title, { description: copy.description })
  else if (copy.level === 'warning') toast.warning(copy.title, { description: copy.description })
  else toast.error(copy.title, { description: copy.description })
}
