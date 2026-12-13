import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { useFilteredEntities, useStudioStore } from './store'
import type { Entity } from './types'

const MOCK_ENTITY: Entity = {
  id: '1',
  name: 'A',
  type: 'note',
  description: 'Desc A',
  content: '',
  tags: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  links: [],
}

/** Corpus for the ranked-query tests: distinct names and distinct timestamps. */
const ALPHA_ENTITY: Entity = {
  ...MOCK_ENTITY,
  id: 'alpha-1',
  name: 'Alpha',
  description: 'First entry',
  updatedAt: '2026-02-01T00:00:00.000Z',
}

const BETA_ENTITY: Entity = {
  ...MOCK_ENTITY,
  id: 'beta-1',
  name: 'Beta',
  description: 'Second entry',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/**
 * Corpus for the search-ordering tests (#1337): term frequency drives
 * relevance (rel-1 > rel-2 > rel-3) while the name and created orders differ,
 * so every ordering under test is distinguishable.
 */
const RELEVANCE_FIRST: Entity = {
  ...MOCK_ENTITY,
  id: 'rel-1',
  name: 'Alpha',
  description: 'quantum quantum quantum',
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const RELEVANCE_SECOND: Entity = {
  ...MOCK_ENTITY,
  id: 'rel-2',
  name: 'Zeta',
  description: 'quantum quantum',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
}
const RELEVANCE_THIRD: Entity = {
  ...MOCK_ENTITY,
  id: 'rel-3',
  name: 'Mid',
  description: 'quantum',
  createdAt: '2026-02-01T00:00:00.000Z',
  updatedAt: '2026-02-01T00:00:00.000Z',
}
const SEARCH_ORDER_CORPUS = [RELEVANCE_FIRST, RELEVANCE_SECOND, RELEVANCE_THIRD]

describe('useFilteredEntities', () => {
  beforeEach(() => {
    // Reset store to a clean state
    useStudioStore.setState({
      entities: [MOCK_ENTITY],
      searchQuery: '',
      typeFilter: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
      currentView: 'home',
    })
  })

  it('returns the same array instance when unrelated store state changes', () => {
    const { result } = renderHook(() => useFilteredEntities())
    const firstResult = result.current

    // Change an unrelated state property
    act(() => {
      useStudioStore.getState().setView('editor')
    })

    const secondResult = result.current

    // Check for referential stability
    expect(firstResult).toBe(secondResult)
  })

  it('returns a new array instance when related store state changes (searchQuery)', async () => {
    const { result } = renderHook(() => useFilteredEntities())
    const firstResult = result.current

    // Change a related state property
    act(() => {
      useStudioStore.getState().setSearchQuery('test')
    })

    // The ranked pass reads the query through useDeferredValue, so the new
    // list arrives a render later instead of inside the keystroke render.
    await waitFor(() => {
      expect(result.current).not.toBe(firstResult)
    })
  })

  it('returns a new array instance when entities change', () => {
    const { result } = renderHook(() => useFilteredEntities())
    const firstResult = result.current

    act(() => {
      useStudioStore.getState().saveEntity({
        ...MOCK_ENTITY,
        id: '2',
        name: 'B',
      })
    })

    const secondResult = result.current
    expect(firstResult).not.toBe(secondResult)
  })

  it('converges the ranked list to the final query', async () => {
    useStudioStore.setState({
      entities: [ALPHA_ENTITY, BETA_ENTITY],
      claims: [],
      searchQuery: '',
      typeFilter: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    })
    const { result } = renderHook(() => useFilteredEntities())
    expect(result.current.map((entity) => entity.id)).toEqual(['alpha-1', 'beta-1'])

    act(() => {
      useStudioStore.getState().setSearchQuery('alpha')
    })

    // The BM25 pass is deferred: the list converges to the query instead of
    // being ranked synchronously inside the keystroke render.
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['alpha-1'])
    })
  })

  it('returns the unfiltered list for an empty or whitespace-only query', async () => {
    useStudioStore.setState({
      entities: [ALPHA_ENTITY, BETA_ENTITY],
      claims: [],
      searchQuery: '   ',
      typeFilter: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    })
    const { result } = renderHook(() => useFilteredEntities())

    // Whitespace is not a query: the whole corpus comes back, sorted.
    expect(result.current.map((entity) => entity.id)).toEqual(['alpha-1', 'beta-1'])

    act(() => {
      useStudioStore.getState().setSearchQuery('alpha')
    })
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['alpha-1'])
    })

    // Clearing the query converges back to the unfiltered corpus.
    act(() => {
      useStudioStore.getState().setSearchQuery('')
    })
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['alpha-1', 'beta-1'])
    })
  })

  it('keeps relevance order regardless of the direction control while a query is active (#1337)', async () => {
    useStudioStore.setState({
      entities: SEARCH_ORDER_CORPUS,
      claims: [],
      searchQuery: 'quantum',
      typeFilter: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    })
    const { result } = renderHook(() => useFilteredEntities())
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-1', 'rel-2', 'rel-3'])
    })

    act(() => {
      useStudioStore.getState().setSortDir('asc')
    })
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-1', 'rel-2', 'rel-3'])
    })
  })

  it('sorts returned matches by an explicit search field (#1337)', async () => {
    useStudioStore.setState({
      entities: SEARCH_ORDER_CORPUS,
      claims: [],
      searchQuery: 'quantum',
      typeFilter: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    })
    let searchField: 'name' | undefined = 'name'
    const { result, rerender } = renderHook(() => useFilteredEntities(searchField))
    // Name descending: Zeta, Mid, Alpha.
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-2', 'rel-3', 'rel-1'])
    })

    act(() => {
      useStudioStore.getState().setSortDir('asc')
    })
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-1', 'rel-3', 'rel-2'])
    })

    // Dropping the override returns to relevance order without touching the
    // browse preferences.
    searchField = undefined
    rerender()
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-1', 'rel-2', 'rel-3'])
    })
  })

  it('restores the browse sort after the query is cleared (#1337)', async () => {
    useStudioStore.setState({
      entities: SEARCH_ORDER_CORPUS,
      claims: [],
      searchQuery: 'quantum',
      typeFilter: 'all',
      sortBy: 'created',
      sortDir: 'desc',
    })
    const { result } = renderHook(() => useFilteredEntities('name'))
    await waitFor(() => {
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-2', 'rel-3', 'rel-1'])
    })

    act(() => {
      useStudioStore.getState().setSearchQuery('')
    })
    await waitFor(() => {
      // Browse sort (created, descending) — not the search-time name sort.
      expect(result.current.map((entity) => entity.id)).toEqual(['rel-1', 'rel-3', 'rel-2'])
    })
  })
})
