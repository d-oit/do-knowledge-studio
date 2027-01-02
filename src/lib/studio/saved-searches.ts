/**
 * Saved searches / smart collections (filter model #1137, wiring #1341).
 *
 * A typed, Zod-validated filter model: text query + mode, entity types, tags,
 * claim status/confidence, updated-within, has-conflicts. Serializable so it
 * syncs and exports; counts are computed by callers (debounced, off main
 * thread in the UI).
 */
import { z } from 'zod'
import {
  MAX_SAVED_SEARCHES,
  SAVED_SEARCH_CLAIM_STATUSES,
  SAVED_SEARCH_MODES,
  SAVED_SEARCH_NAME_MAX_LENGTH,
  SAVED_SEARCH_QUERY_MAX_LENGTH,
  SAVED_SEARCH_TAGS_MAX,
  SAVED_SEARCH_TYPES_MAX,
  SAVED_SEARCH_UPDATED_WITHIN_DAYS_MAX,
} from 'dks-core'
import type { Entity, Claim } from './types'
import type { CustomTypeDef } from './custom-types'
import {
  PropertyPredicatesSchema,
  entityMatchesPropertyPredicates,
  reconcilePropertyPredicates,
} from './property-predicates'

/**
 * The limits and vocabularies come from dks-core, the same constants its
 * backup verifier checks, so the studio schema and the CLI can never
 * disagree on a bound (plan 264 #3 / parity follow-up).
 */
export {
  MAX_SAVED_SEARCHES,
  SAVED_SEARCH_CLAIM_STATUSES,
  SAVED_SEARCH_MODES,
  SAVED_SEARCH_NAME_MAX_LENGTH,
  SAVED_SEARCH_QUERY_MAX_LENGTH,
  SAVED_SEARCH_TAGS_MAX,
  SAVED_SEARCH_TYPES_MAX,
  SAVED_SEARCH_UPDATED_WITHIN_DAYS_MAX,
}

/**
 * Version of the stored property-predicate payload (Plan 299, #1461).
 *
 * Property predicates travel as a versioned group rather than a serialized
 * expression: a reader that meets a version it does not know refuses the group
 * with a named reason instead of guessing at its meaning.
 */
export const PROPERTY_FILTER_SCHEMA_VERSION = 1

/**
 * Zod schema for the versioned property-predicate group a saved view carries.
 *
 * `version` is validated as an integer, not a literal: rejecting it here would
 * reject the whole persistence envelope (and quarantine the library) just
 * because a backup came from a newer build. The build that *applies* the view
 * checks the version and refuses it visibly.
 */
export const PropertyFilterGroupSchema = z.object({
  version: z.number().int(),
  typeId: z.string().min(1).max(64),
  predicates: PropertyPredicatesSchema,
})

/** A saved view's structured property predicates, scoped to one custom type. */
export type PropertyFilterGroup = z.infer<typeof PropertyFilterGroupSchema>

/** Zod schema for one saved search collection. */
export const SavedSearchSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(SAVED_SEARCH_NAME_MAX_LENGTH),
  query: z.string().max(SAVED_SEARCH_QUERY_MAX_LENGTH),
  mode: z.enum(SAVED_SEARCH_MODES),
  types: z.array(z.string()).max(SAVED_SEARCH_TYPES_MAX),
  tags: z.array(z.string()).max(SAVED_SEARCH_TAGS_MAX),
  claimStatus: z.array(z.enum(SAVED_SEARCH_CLAIM_STATUSES)),
  minConfidence: z.number().min(0).max(1),
  updatedWithinDays: z.number().int().min(0).max(SAVED_SEARCH_UPDATED_WITHIN_DAYS_MAX),
  hasConflictsOnly: z.boolean(),
  /**
   * Structured property predicates (Plan 299). Optional *without a default* on
   * purpose: a collection saved before this field existed validates and
   * re-serializes byte-identically, so an older build reads it unchanged.
   */
  propertyFilter: PropertyFilterGroupSchema.optional(),
  createdAt: z.string().min(1),
})

/** Array schema for the persisted envelope and backup payload. */
export const SavedSearchesSchema = z.array(SavedSearchSchema).max(MAX_SAVED_SEARCHES)

/** A saved, named search collection. */
export type SavedSearch = z.infer<typeof SavedSearchSchema>

/** Everything a caller supplies; id and timestamp are derived. */
export type SavedSearchInput = Omit<SavedSearch, 'id' | 'createdAt'>

/** Default filter: match everything. */
export const EMPTY_SAVED_SEARCH_FILTER: Omit<SavedSearch, 'id' | 'name' | 'createdAt' | 'query'> = {
  mode: 'hybrid',
  types: [],
  tags: [],
  claimStatus: [],
  minConfidence: 0,
  updatedWithinDays: 0,
  hasConflictsOnly: false,
}

/** Normalizes a user-typed collection name: trimmed and length-capped. */
export const normalizeSavedSearchName = (name: string): string =>
  name.trim().slice(0, SAVED_SEARCH_NAME_MAX_LENGTH)

/** Builds a persisted collection from user input with derived id/timestamp. */
export const createSavedSearch = (input: SavedSearchInput): SavedSearch =>
  SavedSearchSchema.parse({
    ...input,
    // Stored names are always trimmed and length-capped, mirroring
    // buildSavedGraphView; a whitespace-only name fails the schema here.
    name: normalizeSavedSearchName(input.name),
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  })

/** Why a collection list mutation was refused. */
export type SavedSearchMutationError =
  | 'invalid'
  | 'name-taken'
  | 'limit-reached'
  | 'not-found'

/** Outcome of a validated collection list mutation. */
export type SavedSearchMutation =
  | { ok: true; searches: SavedSearch[]; saved: SavedSearch }
  | { ok: false; reason: SavedSearchMutationError }

/** True when another collection already uses this name, compared case-insensitively. */
export const savedSearchNameTaken = (searches: SavedSearch[], name: string): boolean => {
  const normalized = normalizeSavedSearchName(name).toLowerCase()
  return searches.some((existing) => existing.name.toLowerCase() === normalized)
}

/**
 * Appends a validated collection, enforcing the cap and name uniqueness.
 * Never throws: invalid input is reported through the reason, so store
 * actions stay total.
 */
export const addSavedSearchToList = (
  searches: SavedSearch[],
  input: SavedSearchInput,
): SavedSearchMutation => {
  if (searches.length >= MAX_SAVED_SEARCHES) return { ok: false, reason: 'limit-reached' }
  if (savedSearchNameTaken(searches, input.name)) return { ok: false, reason: 'name-taken' }
  try {
    const saved = createSavedSearch(input)
    return { ok: true, searches: [...searches, saved], saved }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}

/**
 * Renames one collection in place under the same cap and uniqueness rules.
 * The list order is preserved so a rename never shuffles the strip.
 */
export const renameSavedSearchInList = (
  searches: SavedSearch[],
  id: string,
  name: string,
): SavedSearchMutation => {
  const target = searches.find((search) => search.id === id)
  if (target === undefined) return { ok: false, reason: 'not-found' }
  if (savedSearchNameTaken(searches.filter((search) => search.id !== id), name)) {
    return { ok: false, reason: 'name-taken' }
  }
  const normalizedName = normalizeSavedSearchName(name)
  const renamed: SavedSearch = { ...target, name: normalizedName }
  if (!SavedSearchSchema.safeParse(renamed).success || normalizedName.length === 0) {
    return { ok: false, reason: 'invalid' }
  }
  return {
    ok: true,
    searches: searches.map((search) => (search.id === id ? renamed : search)),
    saved: renamed,
  }
}

/** Removes one collection; the notes it matched are never touched. */
export const removeSavedSearchFromList = (searches: SavedSearch[], id: string): SavedSearch[] =>
  searches.filter((search) => search.id !== id)

/**
 * Pure predicate: does an entity match the collection filter (text matched by caller).
 *
 * `customTypes` resolves the collection's property group against the live type
 * registry. A group whose type or fields are gone is *ignored* rather than
 * failing every entity — the apply path refuses it with a named reason, and a
 * strip count must not read zero in the meantime.
 */
export const entityMatchesSavedSearch = (
  entity: Entity,
  filter: Pick<SavedSearch, 'types' | 'tags' | 'updatedWithinDays'> &
    Partial<Pick<SavedSearch, 'propertyFilter'>>,
  now: number = Date.now(),
  customTypes: readonly CustomTypeDef[] = [],
): boolean => {
  if (filter.types.length > 0 && !filter.types.includes(entity.type)) return false
  if (filter.tags.length > 0 && !filter.tags.every((tag) => entity.tags.includes(tag))) return false
  if (filter.updatedWithinDays > 0) {
    const updated = Date.parse(entity.updatedAt)
    if (Number.isNaN(updated)) return false
    const cutoff = now - filter.updatedWithinDays * 24 * 60 * 60 * 1000
    if (updated < cutoff) return false
  }
  const group = filter.propertyFilter
  if (group !== undefined) {
    const fields = customTypes.find((def) => def.id === group.typeId)?.fields
    const { retained } = reconcilePropertyPredicates(group.predicates, fields)
    if (retained.length > 0 && entity.type !== group.typeId) return false
    if (!entityMatchesPropertyPredicates(entity, retained, fields)) return false
  }
  return true
}

/** Counts claims of an entity matching the claim half of the filter. */
export const countMatchingClaims = (
  claims: Claim[],
  entityId: string,
  filter: Pick<SavedSearch, 'claimStatus' | 'minConfidence'>,
): number =>
  claims.filter(
    (claim) =>
      claim.entityId === entityId &&
      (filter.claimStatus.length === 0 || filter.claimStatus.includes(claim.verification)) &&
      claim.confidence >= filter.minConfidence,
  ).length
