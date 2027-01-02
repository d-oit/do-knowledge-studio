import { describe, it, expect } from 'vitest'
import * as hydrationModule from './hydration'
import {
  sanitizeHydration,
  migratePersistedState,
  partializePersistedState,
  hydrateWithOutcome,
} from './hydration'
import { mergeHydratedState, HydrationRejectedError } from '@/test/hydration-helpers'
import { createSavedSearch, EMPTY_SAVED_SEARCH_FILTER } from './saved-searches'
import type { Entity, Claim } from './types'
import type { ValidatedGraph, ValidatedLink, ValidatedMindMap } from './schema'
import type { HistorySnapshot } from './history-snapshot'

const SAMPLE_ENTITY: Entity = {
  id: 'ent-1',
  name: 'Test Entity',
  type: 'note',
  description: 'Test Description',
  content: 'Test Content',
  tags: ['test'],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
}

const SAMPLE_CLAIM: Claim = {
  id: 'claim-1',
  entityId: 'ent-1',
  statement: 'Test statement',
  confidence: 0.9,
  verification: 'unverified',
  version: 1,
  editHistory: [],
}

const createValidPersistedSlice = () => ({
  entities: [SAMPLE_ENTITY],
  claims: [SAMPLE_CLAIM],
  chat: [],
  currentView: 'library' as const,
  typeFilter: 'all' as const,
  sortBy: 'updated' as const,
  sortDir: 'desc' as const,
  tagQuery: '',
  hasDescriptionOnly: false,
  propertyPredicates: [],
  viewMode: 'grid' as const,
  showAll: false,
  rightPanelOpen: true,
  graph: null,
  mindMap: null,
  links: null,
  tags: null,
  graphViews: [],
  customEntityTypes: [],
  proposals: [],
  savedSearches: [],
})

describe('sanitizeHydration', () => {
  it('rejects non-object inputs', () => {
    const invalidInputs = [
      null,
      undefined,
      123,
      'invalid string',
      true,
      ['an', 'array'],
    ]

    invalidInputs.forEach((input) => {
      const verdict = sanitizeHydration(input)
      expect(verdict).toEqual({
        ok: false,
        data: {},
        reason: 'payload is not an object',
      })
    })
  })

  it('accepts valid persisted state and strips envelope version metadata', () => {
    const validSlice = createValidPersistedSlice()
    const inputWithVersion = { ...validSlice, version: 5 }

    const verdict = sanitizeHydration(inputWithVersion)

    expect(verdict.ok).toBe(true)
    expect(verdict.reason).toBeUndefined()
    expect(verdict.data).toEqual(validSlice)
    expect('version' in verdict.data).toBe(false)
  })

  it('fills defaults for advanced filter keys an older envelope omits', () => {
    const {
      tagQuery: _tagQuery,
      hasDescriptionOnly: _hasDescriptionOnly,
      viewMode: _viewMode,
      showAll: _showAll,
      ...legacySlice
    } = createValidPersistedSlice()

    const verdict = sanitizeHydration(legacySlice)

    expect(verdict.ok).toBe(true)
    // Backward compatibility: the keys that already existed still hydrate…
    expect(verdict.data.typeFilter).toBe('all')
    // …and the newer ones land on the store's defaults rather than undefined,
    // so a payload written before they existed is not a half-reset filter UI.
    expect(verdict.data.tagQuery).toBe('')
    expect(verdict.data.hasDescriptionOnly).toBe(false)
    expect(verdict.data.viewMode).toBe('grid')
    expect(verdict.data.showAll).toBe(false)
  })

  it('rejects state with an invalid entity type and formats error reason with path', () => {
    const invalidSlice = {
      ...createValidPersistedSlice(),
      entities: [
        {
          ...SAMPLE_ENTITY,
          type: '', // Blank custom type string is rejected
        },
      ],
    }

    const verdict = sanitizeHydration(invalidSlice)

    expect(verdict.ok).toBe(false)
    expect(verdict.data).toEqual({})
    expect(verdict.reason).toContain('entities.0.type')
  })

  it('accepts entities with a custom registered type string', () => {
    const slice = {
      ...createValidPersistedSlice(),
      entities: [
        {
          ...SAMPLE_ENTITY,
          type: 'roadmap',
        },
      ],
      typeFilter: 'roadmap' as const,
    }

    const verdict = sanitizeHydration(slice)

    expect(verdict.ok).toBe(true)
    expect(verdict.data.entities![0].type).toBe('roadmap')
  })

  it('rejects state with invalid claim structure and formats path', () => {
    const invalidSlice = {
      ...createValidPersistedSlice(),
      claims: [
        {
          ...SAMPLE_CLAIM,
          confidence: 1.5, // Exceeds max 1.0
        },
      ],
    }

    const verdict = sanitizeHydration(invalidSlice)

    expect(verdict.ok).toBe(false)
    expect(verdict.data).toEqual({})
    expect(verdict.reason).toContain('claims.0.confidence')
  })

  it('rejects state with invalid currentView enum', () => {
    const invalidSlice = {
      ...createValidPersistedSlice(),
      currentView: 'non-existent-view',
    }

    const verdict = sanitizeHydration(invalidSlice)

    expect(verdict.ok).toBe(false)
    expect(verdict.data).toEqual({})
    expect(verdict.reason).toContain('currentView')
  })

  it('defaults saved graph views to an empty list for older envelopes', () => {
    const { graphViews: _graphViews, ...legacySlice } = createValidPersistedSlice()
    const verdict = sanitizeHydration(legacySlice)
    expect(verdict.ok).toBe(true)
    expect(verdict.data.graphViews).toEqual([])
  })

  it('accepts valid optional fields such as graph, mindMap, links, and tags', () => {
    const sliceWithOptionals = {
      ...createValidPersistedSlice(),
      graph: {
        nodes: [{ id: 'ent-1', label: 'Node 1', type: 'note' as const, x: 0, y: 0 }],
        edges: [],
      },
      mindMap: {
        nodes: [{ id: 'ent-1', label: 'Mind Node 1', type: 'note' as const }],
        edges: [],
      },
      links: [
        {
          id: 'link-1',
          sourceId: 'ent-1',
          targetId: 'ent-2',
          type: 'relates_to',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      tags: [{ id: 'tag-1', name: 'Important', color: '#ff0000' }],
    }

    const verdict = sanitizeHydration(sliceWithOptionals)

    expect(verdict.ok).toBe(true)
    expect(verdict.data).toEqual(sliceWithOptionals)
  })
})

describe('migratePersistedState', () => {
  it('migrates legacy envelope successfully', () => {
    const legacyState = {
      entities: [
        {
          id: 'e1',
          name: 'Legacy Note',
          type: 'note',
          description: '',
          content: '',
          createdAt: '2025-01-01',
          updatedAt: '2025-01-01',
        },
      ],
      claims: [],
      version: 1,
    }

    const result = migratePersistedState(legacyState, 1)
    // Migration reports through a return value, never a throw: a throw inside
    // zustand's hydrate chain skips the branch that sets `hasHydrated`, so the
    // store would never finish hydrating. Plan 158 P0-3.
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected a successful migration')
    expect(result.state.entities[0]?.id).toBe('e1')
    expect(result.state.entities[0]?.tags).toEqual([])
  })

  it('reports a refusal instead of throwing when the payload is incomplete', () => {
    const result = migratePersistedState({}, 1)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected a refusal')
    expect(result.reason).toBe('no safe migration from version 1')
  })

  it('reports a refusal instead of throwing for an unsupported future version', () => {
    const result = migratePersistedState(createValidPersistedSlice(), 9999)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected a refusal')
    expect(result.reason).toBe('no safe migration from version 9999')
  })
})

describe('partializePersistedState', () => {
  it('picks only persisted fields from state', () => {
    const fullState = {
      ...createValidPersistedSlice(),
      searchQuery: 'ephemeral search query',
      selectedEntityId: 'ent-1',
      commandPaletteOpen: true,
    }

    const partial = partializePersistedState(fullState as ReturnType<typeof createValidPersistedSlice>)

    expect(partial).toEqual(createValidPersistedSlice())
    expect('searchQuery' in partial).toBe(false)
    expect('selectedEntityId' in partial).toBe(false)
  })
})

describe('saved collections in hydration (ADR 060)', () => {
  it('fills an envelope written before collections existed with an empty list', () => {
    const { savedSearches: _omitted, ...legacy } = createValidPersistedSlice()
    void _omitted
    const outcome = hydrateWithOutcome(legacy, {
      ...createValidPersistedSlice(),
      entityHistory: [],
      historyIndex: 0,
    })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.state.savedSearches).toEqual([])
    }
  })

  it('keeps a stored collection list through hydration', () => {
    const saved = createSavedSearch({ name: 'Weekly', query: 'ai', ...EMPTY_SAVED_SEARCH_FILTER })
    const outcome = hydrateWithOutcome(
      { ...createValidPersistedSlice(), savedSearches: [saved] },
      { ...createValidPersistedSlice(), savedSearches: [], entityHistory: [], historyIndex: 0 },
    )
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.state.savedSearches).toEqual([saved])
    }
  })

  it('carries savedSearches through partialize', () => {
    const saved = createSavedSearch({ name: 'Weekly', query: '', ...EMPTY_SAVED_SEARCH_FILTER })
    const partial = partializePersistedState({
      ...createValidPersistedSlice(),
      savedSearches: [saved],
    } as ReturnType<typeof createValidPersistedSlice>)
    expect(partial.savedSearches).toEqual([saved])
  })
})

describe('production hydration surface', () => {
  it('exposes the nonthrowing outcome contract, not the throwing wrapper (plan 264 #26)', () => {
    // The store's persist `merge` cannot use a throwing wrapper: a throw skips
    // the branch that sets `hasHydrated`. The throwing pair exists only for
    // tests, so it must not ship in the production module.
    expect('hydrateWithOutcome' in hydrationModule).toBe(true)
    expect('mergeHydratedState' in hydrationModule).toBe(false)
    expect('HydrationRejectedError' in hydrationModule).toBe(false)
  })
})

describe('mergeHydratedState', () => {
  it('merges valid persisted payload into current state and resets history baseline', () => {
    const currentSeedState = {
      ...createValidPersistedSlice(),
      entities: [],
      claims: [],
      entityHistory: [{ entities: [], claims: [] }],
      historyIndex: 0,
    }

    const persisted = createValidPersistedSlice()

    const merged = mergeHydratedState(persisted, currentSeedState)

    expect(merged.entities).toEqual(persisted.entities)
    expect(merged.historyIndex).toBe(0)
    expect(merged.entityHistory).toHaveLength(1)
    // The rebased baseline holds its own array, not a reference into the
    // hydrated state, and it carries claims so the first undo restores the
    // full corpus. (Per-record it is a shallow copy — see snapshotCorpus.)
    expect(merged.entityHistory[0].entities).not.toBe(merged.entities)
    expect(merged.entityHistory[0].entities).toEqual(merged.entities)
    expect(merged.entityHistory[0].entities).not.toBe(merged.entities[0])
    expect(merged.entityHistory[0].claims).toEqual(merged.claims)
  })

  it('prunes dangling canvas data when hydrating persisted state', () => {
    const graph: ValidatedGraph = {
      nodes: [
        { id: 'ent-1', label: 'Entity', type: 'note', x: 0, y: 0 },
        { id: 'standalone', label: 'Standalone', type: 'note', x: 1, y: 1 },
      ],
      edges: [
        { id: 'keep', source: 'ent-1', target: 'ent-1', relation: 'self' },
        { id: 'drop', source: 'ent-1', target: 'missing', relation: 'dangling' },
      ],
    }
    const mindMap: ValidatedMindMap = {
      nodes: [
        { id: 'ent-1', label: 'Entity', type: 'note' },
        { id: 'standalone', label: 'Standalone', type: 'note' },
      ],
      edges: [
        { id: 'keep', source: 'ent-1', target: 'ent-1', relation: 'self' },
        { id: 'drop', source: 'missing', target: 'ent-1', relation: 'dangling' },
      ],
    }
    const links: ValidatedLink[] = [
      { id: 'keep', sourceId: 'ent-1', targetId: 'ent-1', type: 'self', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'drop', sourceId: 'ent-1', targetId: 'missing', type: 'dangling', createdAt: '2026-01-01T00:00:00.000Z' },
    ]
    const entityHistory: HistorySnapshot[] = [{ entities: [], claims: [] }]
    const currentSeedState = {
      ...createValidPersistedSlice(),
      entities: [] as Entity[],
      claims: [] as Claim[],
      graph: undefined as ValidatedGraph | null | undefined,
      mindMap: undefined as ValidatedMindMap | null | undefined,
      links: undefined as ValidatedLink[] | null | undefined,
      entityHistory,
      historyIndex: 0,
    }
    const persisted = { ...createValidPersistedSlice(), graph, mindMap, links }

    const merged = mergeHydratedState(persisted, currentSeedState)

    expect(merged.graph?.nodes.map((node) => node.id)).toEqual(['ent-1', 'standalone'])
    expect(merged.graph?.edges.map((edge) => edge.id)).toEqual(['keep'])
    expect(merged.mindMap?.nodes.map((node) => node.id)).toEqual(['ent-1', 'standalone'])
    expect(merged.mindMap?.edges.map((edge) => edge.id)).toEqual(['keep'])
    expect(merged.links?.map((link) => link.id)).toEqual(['keep'])
    expect(merged.entityHistory[0]?.canvas?.graph).toBe(merged.graph)
  })

  it('throws HydrationRejectedError on invalid persisted payload during merge', () => {
    const currentSeedState = {
      ...createValidPersistedSlice(),
      entityHistory: [{ entities: [], claims: [] }],
      historyIndex: 0,
    }

    const invalidPersisted = { invalid: true }

    expect(() => mergeHydratedState(invalidPersisted, currentSeedState)).toThrow(
      HydrationRejectedError,
    )
  })
})
