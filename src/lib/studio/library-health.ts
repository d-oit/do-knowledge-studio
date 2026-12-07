/**
 * Library health report (Plan 242 Wave 2).
 *
 * Surfaces the integrity problems that only appeared at export time, plus the
 * duplicate titles that make the library hard to browse. Read-only: every
 * finding names the records involved so the user decides what to fix.
 */
import type { Claim, Entity } from './types'

/** What a finding means for the corpus. */
export type HealthIssueKind = 'broken-link' | 'orphan-claim' | 'duplicate-name'

/** A single actionable finding. */
export interface HealthIssue {
  /** Stable key: kind plus the records involved. */
  id: string
  kind: HealthIssueKind
  /** Short label naming the problem. */
  title: string
  /** The affected record, quoted for recognition. */
  detail: string
  /** Records the user can open, in the order they should look at them. */
  entityIds: string[]
  /** Broken links and orphan claims risk export; duplicates only hinder browsing. */
  severity: 'error' | 'warning'
}

/** Counts for the panel header. */
export interface HealthSummary {
  errors: number
  warnings: number
  total: number
}

/** Case- and punctuation-insensitive key for spotting duplicate titles. */
const nameKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Every broken, orphaned, or duplicated record in the corpus. */
export const buildLibraryHealth = (
  entities: readonly Entity[],
  claims: readonly Claim[],
): HealthIssue[] => {
  const entityIds = new Set(entities.map((entity) => entity.id))
  const issues: HealthIssue[] = []

  for (const entity of entities) {
    for (const link of entity.links) {
      if (entityIds.has(link.targetId)) continue
      issues.push({
        id: `broken-link:${entity.id}:${link.targetId}`,
        kind: 'broken-link',
        title: 'Link points to a missing entity',
        detail: `“${entity.name}” links to a record that no longer exists (${link.relation}).`,
        entityIds: [entity.id],
        severity: 'error',
      })
    }
  }

  for (const claim of claims) {
    if (entityIds.has(claim.entityId)) continue
    issues.push({
      id: `orphan-claim:${claim.id}`,
      kind: 'orphan-claim',
      title: 'Claim has no entity',
      detail: `“${claim.statement}” belongs to a deleted entity. Export refuses until it is removed.`,
      entityIds: [],
      severity: 'error',
    })
  }

  const byName = new Map<string, Entity[]>()
  for (const entity of entities) {
    const key = nameKey(entity.name)
    if (key === '') continue
    byName.set(key, [...(byName.get(key) ?? []), entity])
  }
  for (const group of byName.values()) {
    if (group.length < 2) continue
    const [first] = group
    if (first === undefined) continue
    issues.push({
      id: `duplicate-name:${first.id}`,
      kind: 'duplicate-name',
      title: 'Duplicate title',
      detail: `${group.length} entities share the name “${first.name}”.`,
      entityIds: group.map((entity) => entity.id),
      severity: 'warning',
    })
  }

  // Deterministic order: export-blocking findings first, then by title.
  return issues.sort(
    (a, b) =>
      a.severity.localeCompare(b.severity) ||
      a.title.localeCompare(b.title) ||
      a.id.localeCompare(b.id),
  )
}

/** Counts findings by severity. */
export const summarizeHealth = (issues: readonly HealthIssue[]): HealthSummary => {
  let errors = 0
  let warnings = 0
  for (const issue of issues) {
    if (issue.severity === 'error') errors += 1
    else warnings += 1
  }
  return { errors, warnings, total: issues.length }
}

/** Entity names for a duplicate group, used by the panel's merge control. */
export const duplicateNames = (issue: HealthIssue, names: ReadonlyMap<string, string>): string[] =>
  issue.entityIds.map((id) => names.get(id) ?? id)
