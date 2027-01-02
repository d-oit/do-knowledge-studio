import { describe, expect, it } from 'vitest'
import type { CustomTypeDef } from './custom-types'
import { computeSavedSearchCounts, libraryFiltersFromSavedSearch, savedSearchFromLibraryFilters } from './saved-searches-library'
import { PROPERTY_FILTER_SCHEMA_VERSION, SavedSearchSchema, createSavedSearch, EMPTY_SAVED_SEARCH_FILTER } from './saved-searches'
import type { SavedSearch } from './saved-searches'
import type { Entity } from './types'

const PROJECT_TYPE: CustomTypeDef = {
  id: 'project-x',
  label: 'Project',
  tone: 'sky',
  fields: [
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'due', label: 'Due date', kind: 'date' },
  ],
}

const UNBLOCKED_DUE_THIS_MONTH = [
  { field: 'status', op: 'equals', value: 'unblocked' },
  { field: 'due', op: 'between', value: '2026-03-01', valueTo: '2026-03-31' },
] as const

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: crypto.randomUUID(),
  name: 'Project',
  type: 'project-x',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

/** A saved view written before Plan 299 — no propertyFilter key at all. */
const legacySavedSearch = (overrides: Partial<SavedSearch> = {}): SavedSearch => ({
  id: 'legacy-1',
  name: 'Legacy',
  query: '',
  mode: 'lexical',
  types: ['project-x'],
  tags: [],
  claimStatus: [],
  minConfidence: 0,
  updatedWithinDays: 0,
  hasConflictsOnly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

describe('saving property predicates into a collection', () => {
  it('stores them in a versioned group next to the type', () => {
    const mapping = savedSearchFromLibraryFilters(
      {
        searchQuery: '',
        semanticSearchEnabled: false,
        typeFilter: 'project-x',
        tagQuery: '',
        hasDescriptionOnly: false,
        propertyPredicates: [...UNBLOCKED_DUE_THIS_MONTH],
      },
      [PROJECT_TYPE],
    )
    expect(mapping.ok).toBe(true)
    if (!mapping.ok) return
    expect(mapping.value.propertyFilter).toEqual({
      version: PROPERTY_FILTER_SCHEMA_VERSION,
      typeId: 'project-x',
      predicates: [...UNBLOCKED_DUE_THIS_MONTH],
    })
  })

  it('omits the key entirely when no property predicate is active', () => {
    const mapping = savedSearchFromLibraryFilters({
      searchQuery: '',
      semanticSearchEnabled: false,
      typeFilter: 'project-x',
      tagQuery: '',
      hasDescriptionOnly: false,
      propertyPredicates: [],
    })
    expect(mapping.ok).toBe(true)
    if (!mapping.ok) return
    // Byte-compatibility: an unfiltered collection is written exactly as
    // before Plan 299, so builds that predate the field still read it.
    expect('propertyFilter' in mapping.value).toBe(false)
  })

  it('refuses to save predicates without the type that declares them', () => {
    const mapping = savedSearchFromLibraryFilters(
      {
        searchQuery: '',
        semanticSearchEnabled: false,
        typeFilter: 'all',
        tagQuery: '',
        hasDescriptionOnly: false,
        propertyPredicates: [{ field: 'status', op: 'equals', value: 'unblocked' }],
      },
      [PROJECT_TYPE],
    )
    expect(mapping).toEqual({ ok: false, reason: 'property-without-type' })
  })

  it('refuses to save a predicate the live type no longer declares', () => {
    const mapping = savedSearchFromLibraryFilters(
      {
        searchQuery: '',
        semanticSearchEnabled: false,
        typeFilter: 'project-x',
        tagQuery: '',
        hasDescriptionOnly: false,
        propertyPredicates: [{ field: 'renamed', op: 'equals', value: 'x' }],
      },
      [PROJECT_TYPE],
    )
    expect(mapping).toEqual({ ok: false, reason: 'unknown-property' })
  })
})

describe('applying a collection with property predicates', () => {
  it('restores the type and the predicates together', () => {
    const saved: SavedSearch = legacySavedSearch({
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'project-x',
        predicates: [...UNBLOCKED_DUE_THIS_MONTH],
      },
    })
    const mapped = libraryFiltersFromSavedSearch(saved, [PROJECT_TYPE])
    expect(mapped.ok).toBe(true)
    if (!mapped.ok) return
    expect(mapped.value.typeFilter).toBe('project-x')
    expect(mapped.value.propertyPredicates).toEqual([...UNBLOCKED_DUE_THIS_MONTH])
  })

  it('keeps a pre-Plan-299 collection working unchanged', () => {
    const mapped = libraryFiltersFromSavedSearch(legacySavedSearch(), [PROJECT_TYPE])
    expect(mapped.ok).toBe(true)
    if (!mapped.ok) return
    expect(mapped.value).toEqual({
      searchQuery: '',
      semanticSearchEnabled: false,
      typeFilter: 'project-x',
      tagQuery: '',
      propertyPredicates: [],
    })
  })

  it('refuses a property group from a schema version this build does not know', () => {
    const saved: SavedSearch = legacySavedSearch({
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION + 1,
        typeId: 'project-x',
        predicates: [{ field: 'status', op: 'equals', value: 'unblocked' }],
      },
    })
    expect(libraryFiltersFromSavedSearch(saved, [PROJECT_TYPE])).toEqual({
      ok: false,
      reason: 'unsupported-property-version',
    })
  })

  it('refuses a group whose fields the live type no longer declares', () => {
    const saved: SavedSearch = legacySavedSearch({
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'project-x',
        predicates: [{ field: 'archived', op: 'equals', value: 'yes' }],
      },
    })
    expect(libraryFiltersFromSavedSearch(saved, [PROJECT_TYPE])).toEqual({
      ok: false,
      reason: 'unknown-property',
    })
  })

  it('refuses a group whose type is gone', () => {
    const saved: SavedSearch = legacySavedSearch({
      types: ['deleted-type'],
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'deleted-type',
        predicates: [{ field: 'status', op: 'equals', value: 'x' }],
      },
    })
    expect(libraryFiltersFromSavedSearch(saved, [PROJECT_TYPE])).toEqual({
      ok: false,
      reason: 'unknown-type',
    })
  })
})

describe('collection counts include property predicates', () => {
  it('counts only entities matching the stored predicates', () => {
    const match = makeEntity({ properties: { status: 'unblocked', due: '2026-03-12' } })
    const blocked = makeEntity({ properties: { status: 'blocked', due: '2026-03-12' } })
    const late = makeEntity({ properties: { status: 'unblocked', due: '2026-04-02' } })
    const noDate = makeEntity({ properties: { status: 'unblocked' } })
    const saved = createSavedSearch({
      ...EMPTY_SAVED_SEARCH_FILTER,
      name: 'Unblocked this month',
      query: '',
      types: ['project-x'],
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'project-x',
        predicates: [...UNBLOCKED_DUE_THIS_MONTH],
      },
    })
    const counts = computeSavedSearchCounts(
      [match, blocked, late, noDate],
      [],
      [saved],
      Date.now(),
      [PROJECT_TYPE],
    )
    expect(counts.get(saved.id)).toBe(1)
  })

  it('ignores a stale predicate in a count instead of zeroing it', () => {
    const entity = makeEntity({ properties: { status: 'unblocked' } })
    const saved = createSavedSearch({
      ...EMPTY_SAVED_SEARCH_FILTER,
      name: 'Stale',
      query: '',
      types: ['project-x'],
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'project-x',
        predicates: [{ field: 'renamed', op: 'equals', value: 'x' }],
      },
    })
    const counts = computeSavedSearchCounts([entity], [], [saved], Date.now(), [PROJECT_TYPE])
    expect(counts.get(saved.id)).toBe(1)
  })
})

describe('persisted shape', () => {
  it('round-trips a versioned property group through the schema', () => {
    const saved = createSavedSearch({
      ...EMPTY_SAVED_SEARCH_FILTER,
      name: 'Round trip',
      query: '',
      types: ['project-x'],
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'project-x',
        predicates: [...UNBLOCKED_DUE_THIS_MONTH],
      },
    })
    const reparsed = SavedSearchSchema.parse(JSON.parse(JSON.stringify(saved)))
    expect(reparsed).toEqual(saved)
    expect(reparsed.propertyFilter?.predicates).toHaveLength(2)
  })

  it('never materializes a propertyFilter key on a pre-Plan-299 record', () => {
    const legacy = legacySavedSearch()
    const written = JSON.stringify(SavedSearchSchema.parse(legacy))
    expect(written).not.toContain('propertyFilter')
    expect(JSON.stringify(SavedSearchSchema.parse(JSON.parse(written)))).toBe(written)
  })

  it('drops a malformed predicate instead of rejecting the collection', () => {
    const parsed = SavedSearchSchema.parse({
      ...legacySavedSearch(),
      propertyFilter: {
        version: PROPERTY_FILTER_SCHEMA_VERSION,
        typeId: 'project-x',
        predicates: [{ field: 'status', op: 'sounds-like', value: 'x' }, 'garbage'],
      },
    })
    expect(parsed.propertyFilter?.predicates).toEqual([])
  })
})
