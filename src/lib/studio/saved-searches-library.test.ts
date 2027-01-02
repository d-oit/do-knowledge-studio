import { describe, it, expect } from 'vitest'
import {
  savedSearchFromLibraryFilters,
  libraryFiltersFromSavedSearch,
  computeSavedSearchCounts,
} from './saved-searches-library'
import { createSavedSearch, EMPTY_SAVED_SEARCH_FILTER } from './saved-searches'
import type { Entity, Claim } from './types'
import type { SavedSearch } from './saved-searches'

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: crypto.randomUUID(),
  name: 'Note',
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

const makeClaim = (overrides: Partial<Claim> = {}): Claim => ({
  id: crypto.randomUUID(),
  entityId: 'missing',
  statement: 'statement',
  confidence: 0.5,
  verification: 'unverified',
  ...overrides,
})

describe('savedSearchFromLibraryFilters', () => {
  it('captures query, mode, type, and tag substring semantics', () => {
    const mapping = savedSearchFromLibraryFilters({
      searchQuery: ' ai research ',
      semanticSearchEnabled: true,
      typeFilter: 'note',
      tagQuery: ' drafting ',
      hasDescriptionOnly: false,
    })
    expect(mapping.ok).toBe(true)
    if (!mapping.ok) return
    expect(mapping.value).toEqual({
      name: '',
      query: 'ai research',
      mode: 'hybrid',
      types: ['note'],
      tags: ['drafting'],
      claimStatus: [],
      minConfidence: 0,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
    })
  })

  it('stores the lexical mode and no facets when the Library is unfiltered', () => {
    const mapping = savedSearchFromLibraryFilters({
      searchQuery: '',
      semanticSearchEnabled: false,
      typeFilter: 'all',
      tagQuery: '',
      hasDescriptionOnly: false,
    })
    expect(mapping.ok).toBe(true)
    if (!mapping.ok) return
    expect(mapping.value.mode).toBe('lexical')
    expect(mapping.value.types).toEqual([])
    expect(mapping.value.tags).toEqual([])
  })

  it('refuses the description-only toggle instead of silently dropping it', () => {
    expect(
      savedSearchFromLibraryFilters({
        searchQuery: '',
        semanticSearchEnabled: false,
        typeFilter: 'all',
        tagQuery: '',
        hasDescriptionOnly: true,
      }),
    ).toEqual({ ok: false, reason: 'description-only' })
  })

  it('refuses a query longer than the schema cap', () => {
    expect(
      savedSearchFromLibraryFilters({
        searchQuery: 'x'.repeat(501),
        semanticSearchEnabled: false,
        typeFilter: 'all',
        tagQuery: '',
        hasDescriptionOnly: false,
      }),
    ).toEqual({ ok: false, reason: 'query-too-long' })
  })
})

describe('libraryFiltersFromSavedSearch', () => {
  const savedFrom = (overrides: Partial<SavedSearch>): SavedSearch =>
    createSavedSearch({ name: 'Collection', query: '', ...EMPTY_SAVED_SEARCH_FILTER, ...overrides })

  it('round-trips a Library-captured collection faithfully', () => {
    const capture = savedSearchFromLibraryFilters({
      searchQuery: 'research',
      semanticSearchEnabled: true,
      typeFilter: 'note',
      tagQuery: 'drafting',
      hasDescriptionOnly: false,
    })
    expect(capture.ok).toBe(true)
    if (!capture.ok) return
    const saved = savedFrom({ ...capture.value, name: 'Weekly' })
    const applied = libraryFiltersFromSavedSearch(saved)
    expect(applied.ok).toBe(true)
    if (!applied.ok) return
    expect(applied.value).toEqual({
      searchQuery: 'research',
      semanticSearchEnabled: true,
      typeFilter: 'note',
      tagQuery: 'drafting',
      // Plan 299: restoring a collection always clears any live property
      // predicates, so a collection saved without them cannot inherit the
      // previous view's field comparisons.
      propertyPredicates: [],
    })
  })

  it('refuses facets the Library filters cannot express', () => {
    const base = { name: 'Collection', query: '', ...EMPTY_SAVED_SEARCH_FILTER }
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, types: ['note', 'person'] })),
    ).toEqual({ ok: false, reason: 'multiple-types' })
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, tags: ['a', 'b'] })),
    ).toEqual({ ok: false, reason: 'multiple-tags' })
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, claimStatus: ['unverified'] })),
    ).toEqual({ ok: false, reason: 'claim-filters' })
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, minConfidence: 0.5 })),
    ).toEqual({ ok: false, reason: 'claim-filters' })
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, updatedWithinDays: 7 })),
    ).toEqual({ ok: false, reason: 'claim-filters' })
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, hasConflictsOnly: true })),
    ).toEqual({ ok: false, reason: 'claim-filters' })
  })

  it('refuses a type id this library no longer defines', () => {
    const base = { name: 'Collection', query: '', ...EMPTY_SAVED_SEARCH_FILTER }
    expect(
      libraryFiltersFromSavedSearch(createSavedSearch({ ...base, types: ['retired-custom-x'] })),
    ).toEqual({ ok: false, reason: 'unknown-type' })
  })
})

describe('computeSavedSearchCounts', () => {
  it('counts by exact tags and types, outside the query', () => {
    const now = Date.parse('2026-12-13T00:00:00.000Z')
    const entities = [
      makeEntity({ name: 'Exactly tagged', tags: ['research'] }),
      makeEntity({ name: 'Substring only', tags: ['research methods'] }),
      makeEntity({ name: 'Untagged' }),
    ]
    const saved = createSavedSearch({
      name: 'Tagged',
      query: '',
      ...EMPTY_SAVED_SEARCH_FILTER,
      tags: ['research'],
    })
    const counts = computeSavedSearchCounts(entities, [], [saved], now)
    // Exact-match model semantics: the substring tag does not count.
    expect(counts.get(saved.id)).toBe(1)
  })

  it('counts recency with the injected clock', () => {
    const now = Date.parse('2026-12-13T00:00:00.000Z')
    const recent = makeEntity({ name: 'Fresh', updatedAt: '2026-12-10T00:00:00.000Z' })
    const old = makeEntity({ name: 'Stale', updatedAt: '2026-01-01T00:00:00.000Z' })
    const saved = createSavedSearch({
      name: 'Recent',
      query: '',
      ...EMPTY_SAVED_SEARCH_FILTER,
      updatedWithinDays: 7,
    })
    const counts = computeSavedSearchCounts([recent, old], [], [saved], now)
    expect(counts.get(saved.id)).toBe(1)
  })

  it('counts entities with a claim matching the claim half, indexing claims once', () => {
    const target = makeEntity({ name: 'Unverified' })
    const other = makeEntity({ name: 'Verified' })
    const claims = [
      makeClaim({ entityId: target.id, verification: 'unverified', confidence: 0.9 }),
      makeClaim({ entityId: other.id, verification: 'verified', confidence: 0.4 }),
    ]
    const saved = createSavedSearch({
      name: 'Unverified',
      query: '',
      ...EMPTY_SAVED_SEARCH_FILTER,
      claimStatus: ['unverified'],
    })
    const counts = computeSavedSearchCounts([target, other], claims, [saved])
    expect(counts.get(saved.id)).toBe(1)
  })

  it('narrows counts through the same lexical engine as the Library', () => {
    const research = makeEntity({ name: 'Research notes', content: 'quarterly research summary' })
    const unrelated = makeEntity({ name: 'Groceries', content: 'milk and eggs' })
    const saved = createSavedSearch({
      name: 'Research',
      query: 'research',
      ...EMPTY_SAVED_SEARCH_FILTER,
    })
    const counts = computeSavedSearchCounts([research, unrelated], [], [saved])
    expect(counts.get(saved.id)).toBe(1)
  })

  it('returns zero for an empty corpus without throwing', () => {
    const saved = createSavedSearch({ name: 'Empty', query: 'anything', ...EMPTY_SAVED_SEARCH_FILTER })
    const counts = computeSavedSearchCounts([], [], [saved])
    expect(counts.get(saved.id)).toBe(0)
  })
})
