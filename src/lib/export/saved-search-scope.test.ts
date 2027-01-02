import { describe, it, expect } from 'vitest'
import type { Entity, Claim } from '@/lib/studio/types'
import type { SavedSearch } from '@/lib/studio/saved-searches'
import { computeSavedSearchCounts } from '@/lib/studio/saved-searches-library'
import { evaluateSavedSearchScope } from './saved-search-scope'

/** Builds an entity with only the fields the evaluator reads. */
const makeEntity = (id: string, overrides: Partial<Entity> = {}): Entity => ({
  id,
  name: `Entity ${id}`,
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

/** Builds a claim with an explicit verification state. */
const makeClaim = (
  id: string,
  entityId: string,
  verification: Claim['verification'] = 'verified',
  confidence = 0.9,
): Claim => ({ id, entityId, statement: `statement ${id}`, confidence, verification })

const NOW = Date.parse('2027-01-01T12:00:00.000Z')

const ENTITIES: Entity[] = [
  makeEntity('e1', { name: 'Sourdough starter', tags: ['baking'], updatedAt: '2026-12-31T00:00:00.000Z' }),
  makeEntity('e2', { name: 'Rye flour', type: 'concept', tags: ['baking', 'grain'], updatedAt: '2026-10-01T00:00:00.000Z' }),
  makeEntity('e3', { name: 'Unrelated ledger', tags: ['finance'], updatedAt: '2026-12-30T00:00:00.000Z' }),
]

const CLAIMS: Claim[] = [
  makeClaim('c1', 'e1', 'verified', 0.95),
  makeClaim('c2', 'e2', 'unverified', 0.2),
  makeClaim('c3', 'e3', 'verified', 0.9),
]

/** A fully-specified collection, overridden per test. */
const collection = (overrides: Partial<SavedSearch> = {}): SavedSearch => ({
  id: 's1',
  name: 'Collection',
  query: '',
  mode: 'lexical',
  types: [],
  tags: [],
  claimStatus: [],
  minConfidence: 0,
  updatedWithinDays: 0,
  hasConflictsOnly: false,
  createdAt: '2027-01-01T00:00:00.000Z',
  ...overrides,
})

describe('evaluateSavedSearchScope', () => {
  it('returns the whole domain for an empty collection', () => {
    const result = evaluateSavedSearchScope(ENTITIES, CLAIMS, collection(), NOW)
    expect(result.entityIds).toEqual(['e1', 'e2', 'e3'])
    expect(result.unsupported).toEqual([])
  })

  it('narrows by the collection query through the shared lexical engine', () => {
    const result = evaluateSavedSearchScope(ENTITIES, CLAIMS, collection({ query: 'rye' }), NOW)
    expect(result.entityIds).toEqual(['e2'])
  })

  it('narrows by type, tag and recency facets', () => {
    const typed = evaluateSavedSearchScope(ENTITIES, CLAIMS, collection({ types: ['concept'] }), NOW)
    expect(typed.entityIds).toEqual(['e2'])
    const tagged = evaluateSavedSearchScope(ENTITIES, CLAIMS, collection({ tags: ['baking'] }), NOW)
    expect(tagged.entityIds).toEqual(['e1', 'e2'])
    const recent = evaluateSavedSearchScope(
      ENTITIES,
      CLAIMS,
      collection({ updatedWithinDays: 7 }),
      NOW,
    )
    expect(recent.entityIds).toEqual(['e1', 'e3'])
  })

  it('keeps only entities with a claim matching the claim facets', () => {
    const result = evaluateSavedSearchScope(
      ENTITIES,
      CLAIMS,
      collection({ claimStatus: ['unverified'], minConfidence: 0.1 }),
      NOW,
    )
    expect(result.entityIds).toEqual(['e2'])
  })

  it('reports a facet it cannot evaluate instead of silently widening the domain', () => {
    const result = evaluateSavedSearchScope(ENTITIES, CLAIMS, collection({ hasConflictsOnly: true }), NOW)
    expect(result.unsupported).toEqual(['has-conflicts'])
    expect(result.entityIds).toEqual(['e1', 'e2', 'e3'])
  })

  it('agrees with the Library collection counts the strip renders', () => {
    const searches = [
      collection({ id: 's1', query: 'baking' }),
      collection({ id: 's2', tags: ['baking'], claimStatus: ['verified'] }),
      collection({ id: 's3', types: ['concept'] }),
    ]
    const counts = computeSavedSearchCounts(ENTITIES, CLAIMS, searches, NOW)
    for (const saved of searches) {
      const scope = evaluateSavedSearchScope(ENTITIES, CLAIMS, saved, NOW)
      expect(scope.entityIds.length).toBe(counts.get(saved.id))
    }
  })

  it('stays empty when nothing matches, so no caller can fall back to the corpus', () => {
    const result = evaluateSavedSearchScope(ENTITIES, CLAIMS, collection({ query: 'nonexistentterm' }), NOW)
    expect(result.entityIds).toEqual([])
    expect(result.unsupported).toEqual([])
  })
})
