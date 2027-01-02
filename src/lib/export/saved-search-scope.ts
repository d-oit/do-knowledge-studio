/**
 * Evaluated saved-collection domains for export scoping (Issue #1449).
 *
 * A saved collection is a filter (ADR 060), not a fixed list of ids, so the
 * export scope has to evaluate it. This module reuses the Library's own
 * predicates — `entityMatchesSavedSearch` for the structural facets and the
 * shared BM25 engine for the text query — so a collection that shows "4" in the
 * Library strip resolves to those same four records here (asserted by the
 * parity test).
 *
 * A facet the evaluation cannot honor is reported, never ignored: widening a
 * collection silently would export records the user did not pick.
 */
import { search } from '@/lib/search/retrieval'
import {
  countMatchingClaims,
  entityMatchesSavedSearch,
  type SavedSearch,
} from '@/lib/studio/saved-searches'
import type { Entity, Claim } from '@/lib/studio/types'

/**
 * Minimum result capacity for the lexical pass. Mirrors the Library's own
 * collection counts (`saved-searches-library.ts`), because a shared capacity is
 * what makes the two agree.
 */
const SCOPE_SEARCH_MIN_CAPACITY = 100

/** Facets the evaluator cannot honor, named so the preflight can disclose them. */
export type UnsupportedScopeFacet = 'has-conflicts'

/** The evaluated domain of one saved collection. */
export interface SavedSearchScope {
  /** Entity ids the collection matches, in corpus order. */
  entityIds: string[]
  /** Facets that were not evaluated (empty when the domain is complete). */
  unsupported: UnsupportedScopeFacet[]
}

/**
 * Evaluates one saved collection against the corpus.
 *
 * @param entities - The corpus entities.
 * @param claims - The corpus claims.
 * @param saved - The collection to evaluate.
 * @param now - Clock for the `updatedWithinDays` facet.
 * @returns The matching entity ids and any facet that could not be honored.
 */
export const evaluateSavedSearchScope = (
  entities: Entity[],
  claims: Claim[],
  saved: Pick<
    SavedSearch,
    'query' | 'types' | 'tags' | 'claimStatus' | 'minConfidence' | 'updatedWithinDays' | 'hasConflictsOnly'
  >,
  now: number = Date.now(),
): SavedSearchScope => {
  const claimsByEntity = new Map<string, Claim[]>()
  for (const claim of claims) {
    const group = claimsByEntity.get(claim.entityId)
    if (group === undefined) claimsByEntity.set(claim.entityId, [claim])
    else group.push(claim)
  }

  let matching = entities.filter((entity) => entityMatchesSavedSearch(entity, saved, now))

  const query = saved.query.trim()
  if (query !== '') {
    const results = search(
      entities,
      claims,
      query,
      Math.max(entities.length + claims.length, SCOPE_SEARCH_MIN_CAPACITY),
    )
    const entityIds = new Set<string>()
    for (const result of results) {
      const entityId = result.type === 'entity' ? result.id : result.entityId
      if (entityId !== undefined) entityIds.add(entityId)
    }
    matching = matching.filter((entity) => entityIds.has(entity.id))
  }

  if (saved.claimStatus.length > 0 || saved.minConfidence > 0) {
    matching = matching.filter(
      (entity) => countMatchingClaims(claimsByEntity.get(entity.id) ?? [], entity.id, saved) > 0,
    )
  }

  return {
    entityIds: matching.map((entity) => entity.id),
    // The conflict facet needs a detector this layer does not own; saying so is
    // the honest option (the Library's own counts ignore it as well).
    unsupported: saved.hasConflictsOnly ? ['has-conflicts'] : [],
  }
}
