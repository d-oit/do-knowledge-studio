/**
 * Library ↔ saved-search mapping and counting (ADR 060, issue #1341).
 *
 * The Library's live filter state and the saved-search model do not share a
 * vocabulary one-to-one: the live tag filter is a substring test while the
 * model stores exact tags, the live description-only toggle has no model
 * field, and the Library cannot express claim/conflict/recency facets. Both
 * directions below are total — they return a faithful translation or a named
 * refusal, so an unrepresentable filter combination is never silently
 * dropped when saving or re-applying a collection.
 */
import { search } from '@/lib/search/retrieval'
import { getEntityTypeDefs } from './entity-types'
import type { CustomTypeDef } from './custom-types'
import { reconcilePropertyPredicates, type PropertyPredicate } from './property-predicates'
import {
  PROPERTY_FILTER_SCHEMA_VERSION,
  countMatchingClaims,
  entityMatchesSavedSearch,
  type SavedSearch,
  type SavedSearchInput,
} from './saved-searches'
import type { AnyEntityType, Claim, Entity } from './types'

/** Hard cap on saved-search query text (mirrors SavedSearchSchema). */
export const SAVED_SEARCH_QUERY_MAX_LENGTH = 500

/** Minimum result capacity for BM25 collection counts (mirrors the Library's own search). */
const COUNT_SEARCH_MIN_CAPACITY = 100

/** Library filter controls a collection can capture when being saved. */
export interface LibrarySaveFilters {
  searchQuery: string
  semanticSearchEnabled: boolean
  typeFilter: AnyEntityType | 'all'
  tagQuery: string
  hasDescriptionOnly: boolean
  /** Structured property predicates for the active custom type (Plan 299). */
  propertyPredicates?: readonly PropertyPredicate[]
}

/** Library filter controls re-applied from a collection. */
export interface LibraryApplyFilters {
  searchQuery: string
  semanticSearchEnabled: boolean
  typeFilter: AnyEntityType | 'all'
  tagQuery: string
  /** Structured property predicates to restore alongside the type. */
  propertyPredicates: PropertyPredicate[]
}

/**
 * Why a translation was refused. The UI maps each reason to localized copy;
 * nothing here is user-facing text.
 */
export type SavedSearchMappingError =
  | 'description-only'
  | 'query-too-long'
  | 'multiple-types'
  | 'multiple-tags'
  | 'claim-filters'
  | 'unknown-type'
  | 'property-without-type'
  | 'unknown-property'
  | 'unsupported-property-version'

export type SavedSearchMapping<T> =
  | { ok: true; value: T }
  | { ok: false; reason: SavedSearchMappingError }

/**
 * True when a type id is one this library can render. The runtime registry
 * carries built-in and plugin types; `customTypes` carries the persisted
 * definitions (with their fields), which register only after hydration.
 */
const isKnownType = (id: string, customTypes: readonly CustomTypeDef[]): boolean =>
  customTypes.some((def) => def.id === id) || getEntityTypeDefs().some((def) => def.id === id)

/** Captures the Library's active filter state as collection input. */
export const savedSearchFromLibraryFilters = (
  filters: LibrarySaveFilters,
  customTypes: readonly CustomTypeDef[] = [],
): SavedSearchMapping<SavedSearchInput> => {
  if (filters.hasDescriptionOnly) {
    return { ok: false, reason: 'description-only' }
  }
  const query = filters.searchQuery.trim()
  if (query.length > SAVED_SEARCH_QUERY_MAX_LENGTH) {
    return { ok: false, reason: 'query-too-long' }
  }
  const tag = filters.tagQuery.trim()
  const predicates = filters.propertyPredicates ?? []
  let propertyFilter: SavedSearchInput['propertyFilter']
  if (predicates.length > 0) {
    // A predicate is scoped to the type that declares its fields, so a
    // property filter with no custom type active cannot be represented.
    if (filters.typeFilter === 'all') return { ok: false, reason: 'property-without-type' }
    const fields = customTypes.find((def) => def.id === filters.typeFilter)?.fields
    const { dropped } = reconcilePropertyPredicates(predicates, fields)
    if (dropped.length > 0) return { ok: false, reason: 'unknown-property' }
    propertyFilter = {
      version: PROPERTY_FILTER_SCHEMA_VERSION,
      typeId: filters.typeFilter,
      predicates: [...predicates],
    }
  }
  return {
    ok: true,
    value: {
      name: '',
      query,
      mode: filters.semanticSearchEnabled ? 'hybrid' : 'lexical',
      types: filters.typeFilter === 'all' ? [] : [filters.typeFilter],
      // The live tag filter matches substrings, the model exact tags; on
      // apply the stored tag returns to the same substring control, so the
      // filter the user experienced is preserved end to end.
      tags: tag === '' ? [] : [tag],
      claimStatus: [],
      minConfidence: 0,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
      // Omitted entirely when inactive: a collection with no property filter
      // serializes exactly as it did before Plan 299.
      ...(propertyFilter !== undefined ? { propertyFilter } : {}),
    },
  }
}

/** Translates a collection back into the Library's filter controls. */
export const libraryFiltersFromSavedSearch = (
  saved: SavedSearch,
  customTypes: readonly CustomTypeDef[] = [],
): SavedSearchMapping<LibraryApplyFilters> => {
  if (saved.types.length > 1) return { ok: false, reason: 'multiple-types' }
  // Custom types are legitimate string ids, so the schema keeps them
  // free-form; the vocabulary check happens here, against the live registry
  // — a stored id from a since-deleted custom type must not reach the type
  // filter.
  if (saved.types.length === 1 && !isKnownType(saved.types[0], customTypes)) {
    return { ok: false, reason: 'unknown-type' }
  }
  if (saved.tags.length > 1) return { ok: false, reason: 'multiple-tags' }
  if (
    saved.claimStatus.length > 0 ||
    saved.minConfidence > 0 ||
    saved.updatedWithinDays > 0 ||
    saved.hasConflictsOnly
  ) {
    return { ok: false, reason: 'claim-filters' }
  }
  const group = saved.propertyFilter
  if (group !== undefined) {
    if (group.version !== PROPERTY_FILTER_SCHEMA_VERSION) {
      return { ok: false, reason: 'unsupported-property-version' }
    }
    if (!isKnownType(group.typeId, customTypes)) return { ok: false, reason: 'unknown-type' }
    const fields = customTypes.find((def) => def.id === group.typeId)?.fields
    const { retained, dropped } = reconcilePropertyPredicates(group.predicates, fields)
    if (dropped.length > 0) return { ok: false, reason: 'unknown-property' }
    return {
      ok: true,
      value: {
        searchQuery: saved.query,
        semanticSearchEnabled: saved.mode !== 'lexical',
        typeFilter: group.typeId,
        tagQuery: saved.tags[0] ?? '',
        propertyPredicates: retained,
      },
    }
  }
  return {
    ok: true,
    value: {
      searchQuery: saved.query,
      semanticSearchEnabled: saved.mode !== 'lexical',
      typeFilter: saved.types[0] ?? 'all',
      tagQuery: saved.tags[0] ?? '',
      propertyPredicates: [],
    },
  }
}

/**
 * Counts the entities each collection matches, outside the render path.
 *
 * Claims are indexed once per corpus, queries share one BM25 pass per distinct
 * text, and every count reuses the model's own predicates
 * ({@link entityMatchesSavedSearch}, {@link countMatchingClaims}). Queries run
 * through the same lexical engine the Library ranks with; the semantic half of
 * a hybrid collection is never counted, so an inert strip never triggers a
 * model download or a remote call.
 */
export const computeSavedSearchCounts = (
  entities: Entity[],
  claims: Claim[],
  searches: SavedSearch[],
  now: number = Date.now(),
  customTypes: readonly CustomTypeDef[] = [],
): Map<string, number> => {
  const claimsByEntity = new Map<string, Claim[]>()
  for (const claim of claims) {
    const group = claimsByEntity.get(claim.entityId)
    if (group === undefined) claimsByEntity.set(claim.entityId, [claim])
    else group.push(claim)
  }
  const entityIds = new Set(entities.map((entity) => entity.id))
  const queryMatches = new Map<string, Set<string>>()
  const matchesForQuery = (query: string): Set<string> => {
    const cached = queryMatches.get(query)
    if (cached !== undefined) return cached
    const results = search(entities, claims, query, Math.max(entities.length + claims.length, COUNT_SEARCH_MIN_CAPACITY))
    const ids = new Set<string>()
    for (const result of results) {
      const entityId = result.type === 'entity' ? result.id : result.entityId
      if (entityId !== undefined && entityIds.has(entityId)) ids.add(entityId)
    }
    queryMatches.set(query, ids)
    return ids
  }
  const counts = new Map<string, number>()
  for (const saved of searches) {
    let matching = entities.filter((entity) => entityMatchesSavedSearch(entity, saved, now, customTypes))
    const query = saved.query.trim()
    if (query !== '') {
      const ids = matchesForQuery(query)
      matching = matching.filter((entity) => ids.has(entity.id))
    }
    if (saved.claimStatus.length > 0 || saved.minConfidence > 0) {
      matching = matching.filter(
        (entity) => countMatchingClaims(claimsByEntity.get(entity.id) ?? [], entity.id, saved) > 0,
      )
    }
    counts.set(saved.id, matching.length)
  }
  return counts
}
