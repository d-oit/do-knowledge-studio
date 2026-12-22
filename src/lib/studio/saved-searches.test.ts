import { describe, it, expect } from 'vitest'
import { MAX_SAVED_SEARCHES as CORE_MAX_SAVED_SEARCHES, SAVED_SEARCH_NAME_MAX_LENGTH as CORE_NAME_MAX_LENGTH } from 'dks-core'
import {
  SavedSearchSchema,
  MAX_SAVED_SEARCHES,
  SAVED_SEARCH_NAME_MAX_LENGTH,
  createSavedSearch,
  entityMatchesSavedSearch,
  countMatchingClaims,
  EMPTY_SAVED_SEARCH_FILTER,
  addSavedSearchToList,
  renameSavedSearchInList,
  removeSavedSearchFromList,
  savedSearchNameTaken,
} from './saved-searches'
import type { Entity, Claim } from './types'
import type { SavedSearch } from './saved-searches'

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: crypto.randomUUID(),
  name: 'Test',
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  links: [],
  ...overrides,
})

describe('SavedSearchSchema', () => {
  it('uses the same limits as the dks-core verifier', () => {
    expect(MAX_SAVED_SEARCHES).toBe(CORE_MAX_SAVED_SEARCHES)
    expect(SAVED_SEARCH_NAME_MAX_LENGTH).toBe(CORE_NAME_MAX_LENGTH)
  })
  it('validates a created collection', () => {
    const saved = createSavedSearch({ name: 'Research', query: 'ai', ...EMPTY_SAVED_SEARCH_FILTER })
    expect(SavedSearchSchema.safeParse(saved).success).toBe(true)
  })

  it('rejects an over-long query', () => {
    const result = SavedSearchSchema.safeParse({
      id: 'x',
      name: 'n',
      query: 'q'.repeat(501),
      ...EMPTY_SAVED_SEARCH_FILTER,
      createdAt: new Date().toISOString(),
    })
    expect(result.success).toBe(false)
  })
})

describe('entityMatchesSavedSearch', () => {
  it('matches everything with the empty filter', () => {
    expect(entityMatchesSavedSearch(makeEntity({ type: 'note' }), EMPTY_SAVED_SEARCH_FILTER)).toBe(true)
  })

  it('filters by type and tags', () => {
    const entity = makeEntity({ type: 'person', tags: ['research'] })
    expect(entityMatchesSavedSearch(entity, { ...EMPTY_SAVED_SEARCH_FILTER, types: ['note'] })).toBe(false)
    expect(entityMatchesSavedSearch(entity, { ...EMPTY_SAVED_SEARCH_FILTER, tags: ['research'] })).toBe(true)
    expect(entityMatchesSavedSearch(entity, { ...EMPTY_SAVED_SEARCH_FILTER, tags: ['other'] })).toBe(false)
  })

  it('filters by recency with an injected clock', () => {
    const now = Date.parse('2026-11-15T00:00:00.000Z')
    const recent = makeEntity({ updatedAt: '2026-11-14T00:00:00.000Z' })
    const old = makeEntity({ updatedAt: '2026-01-01T00:00:00.000Z' })
    const filter = { ...EMPTY_SAVED_SEARCH_FILTER, updatedWithinDays: 7 }
    expect(entityMatchesSavedSearch(recent, filter, now)).toBe(true)
    expect(entityMatchesSavedSearch(old, filter, now)).toBe(false)
  })
})

describe('countMatchingClaims', () => {
  it('counts by status and confidence', () => {
    const claims: Claim[] = [
      { id: 'c1', entityId: 'e1', statement: 's', confidence: 0.9, verification: 'verified', createdAt: '', updatedAt: '' },
      { id: 'c2', entityId: 'e1', statement: 's', confidence: 0.2, verification: 'unverified', createdAt: '', updatedAt: '' },
    ]
    expect(countMatchingClaims(claims, 'e1', { claimStatus: [], minConfidence: 0 })).toBe(2)
    expect(countMatchingClaims(claims, 'e1', { claimStatus: ['verified'], minConfidence: 0 })).toBe(1)
    expect(countMatchingClaims(claims, 'e1', { claimStatus: [], minConfidence: 0.5 })).toBe(1)
    expect(countMatchingClaims(claims, 'other', { claimStatus: [], minConfidence: 0 })).toBe(0)
  })
})

describe('saved-search list mutations', () => {
  const saved = (name: string): SavedSearch =>
    createSavedSearch({ name, query: '', ...EMPTY_SAVED_SEARCH_FILTER })

  it('appends a validated collection and reports the stored record', () => {
    const result = addSavedSearchToList([], { name: 'Research', query: 'ai', ...EMPTY_SAVED_SEARCH_FILTER })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.searches).toHaveLength(1)
      expect(result.saved.name).toBe('Research')
      expect(SavedSearchSchema.safeParse(result.saved).success).toBe(true)
    }
  })

  it('refuses a duplicate name regardless of case or surrounding whitespace', () => {
    const searches = [saved('Research')]
    expect(savedSearchNameTaken(searches, 'research')).toBe(true)
    expect(savedSearchNameTaken(searches, '  RESEARCH ')).toBe(true)
    expect(savedSearchNameTaken(searches, 'Reading')).toBe(false)
    expect(addSavedSearchToList(searches, { name: ' research ', query: '', ...EMPTY_SAVED_SEARCH_FILTER })).toEqual({
      ok: false,
      reason: 'name-taken',
    })
  })

  it('refuses the 51st collection', () => {
    const searches = Array.from({ length: 50 }, (_, index) => saved(`Collection ${index}`))
    expect(addSavedSearchToList(searches, { name: 'One more', query: '', ...EMPTY_SAVED_SEARCH_FILTER })).toEqual({
      ok: false,
      reason: 'limit-reached',
    })
  })

  it('refuses input that fails the schema instead of throwing', () => {
    expect(
      addSavedSearchToList([], { name: '   ', query: '', ...EMPTY_SAVED_SEARCH_FILTER }),
    ).toEqual({ ok: false, reason: 'invalid' })
  })

  it('renames in place, preserving list order and position', () => {
    const searches = [saved('A'), saved('B'), saved('C')]
    const result = renameSavedSearchInList(searches, searches[1].id, 'Renamed')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.searches.map((entry) => entry.name)).toEqual(['A', 'Renamed', 'C'])
    }
  })

  it('refuses renames that collide, miss the target, or are empty', () => {
    const searches = [saved('A'), saved('B')]
    expect(renameSavedSearchInList(searches, searches[0].id, 'B')).toEqual({
      ok: false,
      reason: 'name-taken',
    })
    expect(renameSavedSearchInList(searches, 'missing', 'C')).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect(renameSavedSearchInList(searches, searches[0].id, '   ')).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })

  it('removes only the targeted collection', () => {
    const searches = [saved('A'), saved('B')]
    const next = removeSavedSearchFromList(searches, searches[0].id)
    expect(next.map((entry) => entry.name)).toEqual(['B'])
    expect(removeSavedSearchFromList(searches, 'missing')).toHaveLength(2)
  })
})
