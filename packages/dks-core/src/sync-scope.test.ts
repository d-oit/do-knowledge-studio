import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SYNC_SCOPE,
  SYNC_SCOPE_SCHEMA_VERSION,
  computeScopeClosure,
  countScopeEntities,
  filterClaimsByScope,
  filterEntitiesByScope,
  type SyncScope,
} from './sync-scope.js'

const makeEntity = (id: string, links?: { targetId: string; relation: string }[]) => ({
  id,
  links,
})

const makeClaim = (id: string, entityId: string) => ({ id, entityId })

describe('sync-scope', () => {
  describe('DEFAULT_SYNC_SCOPE', () => {
    it('defaults to all (legacy mode) for backward compatibility', () => {
      expect(DEFAULT_SYNC_SCOPE.mode).toBe('all')
      expect(DEFAULT_SYNC_SCOPE.entityIds).toEqual([])
      expect(DEFAULT_SYNC_SCOPE.schemaVersion).toBe(SYNC_SCOPE_SCHEMA_VERSION)
    })
  })

  describe('computeScopeClosure', () => {
    const entities = [
      makeEntity('a', [{ targetId: 'b', relation: 'related' }]),
      makeEntity('b', [{ targetId: 'c', relation: 'related' }]),
      makeEntity('c'),
      makeEntity('d'), // disconnected
    ]

    it('returns empty set for local-only', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'local-only', entityIds: [] }
      expect(computeScopeClosure(scope, entities).size).toBe(0)
    })

    it('returns all IDs for all mode', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'all', entityIds: [] }
      const closure = computeScopeClosure(scope, entities)
      expect(closure.size).toBe(4)
      expect(closure.has('a')).toBe(true)
      expect(closure.has('d')).toBe(true)
    })

    it('returns only selected IDs when no links exist', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['d'] }
      const closure = computeScopeClosure(scope, entities)
      expect(closure.size).toBe(1)
      expect(closure.has('d')).toBe(true)
    })

    it('expands through link targets for coherence', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['a'] }
      const closure = computeScopeClosure(scope, entities)
      // a → b → c are all included through link closure
      expect(closure.has('a')).toBe(true)
      expect(closure.has('b')).toBe(true)
      expect(closure.has('c')).toBe(true)
      // d is disconnected, not included
      expect(closure.has('d')).toBe(false)
    })

    it('handles cycles without infinite loop', () => {
      const cyclic = [
        makeEntity('x', [{ targetId: 'y', relation: 'related' }]),
        makeEntity('y', [{ targetId: 'x', relation: 'related' }]),
      ]
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['x'] }
      const closure = computeScopeClosure(scope, cyclic)
      expect(closure.size).toBe(2)
    })

    it('ignores links to unknown entity IDs', () => {
      const withDangling = [makeEntity('a', [{ targetId: 'ghost', relation: 'related' }])]
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['a'] }
      const closure = computeScopeClosure(scope, withDangling)
      expect(closure.size).toBe(1)
      expect(closure.has('ghost')).toBe(false)
    })

    it('ignores selected IDs that do not exist', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['ghost'] }
      const closure = computeScopeClosure(scope, entities)
      expect(closure.size).toBe(0)
    })
  })

  describe('filterEntitiesByScope', () => {
    const entities = [makeEntity('a'), makeEntity('b'), makeEntity('c')]

    it('returns empty for local-only', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'local-only', entityIds: [] }
      expect(filterEntitiesByScope(entities, scope)).toEqual([])
    })

    it('returns all for all mode', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'all', entityIds: [] }
      expect(filterEntitiesByScope(entities, scope)).toHaveLength(3)
    })

    it('returns only selected for selected mode', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['a', 'c'] }
      const result = filterEntitiesByScope(entities, scope)
      expect(result).toHaveLength(2)
      expect(result.map((e) => e.id)).toEqual(['a', 'c'])
    })
  })

  describe('filterClaimsByScope', () => {
    const entities = [makeEntity('a'), makeEntity('b')]
    const claims = [makeClaim('c1', 'a'), makeClaim('c2', 'b'), makeClaim('c3', 'a')]

    it('returns empty for local-only', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'local-only', entityIds: [] }
      expect(filterClaimsByScope(claims, scope, entities)).toEqual([])
    })

    it('returns all for all mode', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'all', entityIds: [] }
      expect(filterClaimsByScope(claims, scope, entities)).toHaveLength(3)
    })

    it('returns only claims whose entity is in scope', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['a'] }
      const result = filterClaimsByScope(claims, scope, entities)
      expect(result).toHaveLength(2)
      expect(result.map((c) => c.id)).toEqual(['c1', 'c3'])
    })
  })

  describe('countScopeEntities', () => {
    const entities = [makeEntity('a'), makeEntity('b'), makeEntity('c')]

    it('counts zero included for local-only', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'local-only', entityIds: [] }
      expect(countScopeEntities(scope, entities)).toEqual({ included: 0, excluded: 3, total: 3 })
    })

    it('counts all included for all mode', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'all', entityIds: [] }
      expect(countScopeEntities(scope, entities)).toEqual({ included: 3, excluded: 0, total: 3 })
    })

    it('counts selected subset', () => {
      const scope: SyncScope = { schemaVersion: 1, mode: 'selected', entityIds: ['a'] }
      expect(countScopeEntities(scope, entities)).toEqual({ included: 1, excluded: 2, total: 3 })
    })
  })
})
