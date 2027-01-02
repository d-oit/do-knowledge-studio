/**
 * The honest result of one export (Issue #1449).
 *
 * The export view used to report "downloaded" for every format and every scope,
 * which is true of the download and false of the file. This module derives what
 * a result actually contains from the resolved plan, so the completion copy can
 * never be kinder than the artifact.
 */
import {
  planTotalEntities,
  type ExcludedCounts,
  type ExportScope,
  type ExportSelectionPlan,
} from '@/lib/export/selection'
import type { ExportFormatId, LibraryPayload } from './export-types'

/** What a completed export contains, relative to the scope it was asked for. */
export interface ExportResult {
  /** Format that was built. */
  format: ExportFormatId
  /** Scope the plan resolved. */
  scopeKind: ExportScope['kind']
  /** Records that reached the artifact. */
  included: { entities: number; claims: number; links: number; tags: number }
  /** Records the scope left out on purpose. */
  excluded: ExcludedCounts
  /** Entities the corpus holds in total (included plus excluded). */
  totalEntities: number
  /** Cross-scope references the artifact keeps as disclosed id stubs. */
  stubLinks: number
  /** Selected ids that no longer exist in the corpus. */
  missingRecordIds: string[]
  /** Link records the dependency policy removed. */
  removedLinks: number
  /** True only when the artifact loses nothing the scope asked for. */
  complete: boolean
}

/**
 * Builds the result for a completed export.
 *
 * @param format - The format that produced the artifact.
 * @param plan - The resolved selection the artifact was built from.
 * @returns The result, with `complete` false as soon as anything was skipped.
 */
export const buildExportResult = (
  format: ExportFormatId,
  plan: ExportSelectionPlan,
): ExportResult => ({
  format,
  scopeKind: plan.scope.kind,
  included: {
    entities: plan.entities.length,
    claims: plan.claims.length,
    links: plan.links.length,
    tags: plan.tags.length,
  },
  excluded: plan.excluded,
  totalEntities: planTotalEntities(plan),
  stubLinks: plan.stubbedLinks.length,
  missingRecordIds: plan.selectedMissingIds,
  removedLinks: plan.droppedLinks,
  complete: !plan.lossy,
})

/**
 * Narrows a plan to the payload shape the JSON summary printer reads.
 *
 * @param plan - The resolved selection.
 * @returns The plan's payload, without a `undefined` section standing in for a
 *   section the corpus does not have.
 */
export const planSummaryPayload = (plan: ExportSelectionPlan): LibraryPayload => ({
  entities: plan.entities,
  claims: plan.claims,
  graph: plan.graph,
  mindMap: plan.mindMap,
  links: plan.links,
  tags: plan.tags,
})
