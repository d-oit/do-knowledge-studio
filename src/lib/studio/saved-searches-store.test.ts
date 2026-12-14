import { describe, it, expect, beforeEach } from 'vitest'
import { useStudioStore } from './store'
import { makeEntity, resetStore } from './test-helpers'
import { EMPTY_SAVED_SEARCH_FILTER, MAX_SAVED_SEARCHES, type SavedSearchInput } from './saved-searches'

const input = (name: string): SavedSearchInput => ({ name, query: 'ai', ...EMPTY_SAVED_SEARCH_FILTER })

describe('saved collections store actions (ADR 060)', () => {
  beforeEach(() => {
    resetStore({ entities: [], claims: [], chat: [], entityHistory: [{ entities: [], claims: [] }] })
  })

  it('adds a collection and returns the stored record', () => {
    const result = useStudioStore.getState().addSavedSearch(input('Research'))
    expect(result.ok).toBe(true)
    expect(useStudioStore.getState().savedSearches).toHaveLength(1)
  })

  it('refuses a duplicate name and stores nothing', () => {
    useStudioStore.getState().addSavedSearch(input('Research'))
    const result = useStudioStore.getState().addSavedSearch(input(' research '))
    expect(result).toEqual({ ok: false, reason: 'name-taken' })
    expect(useStudioStore.getState().savedSearches).toHaveLength(1)
  })

  it('refuses the 51st collection', () => {
    for (let index = 0; index < MAX_SAVED_SEARCHES; index += 1) {
      useStudioStore.getState().addSavedSearch(input(`Collection ${index}`))
    }
    const result = useStudioStore.getState().addSavedSearch(input('One more'))
    expect(result).toEqual({ ok: false, reason: 'limit-reached' })
    expect(useStudioStore.getState().savedSearches).toHaveLength(MAX_SAVED_SEARCHES)
  })

  it('renames in place and refuses collisions', () => {
    const first = useStudioStore.getState().addSavedSearch(input('A'))
    useStudioStore.getState().addSavedSearch(input('B'))
    if (!first.ok) throw new Error('fixture failed')
    const renamed = useStudioStore.getState().renameSavedSearch(first.saved.id, 'Weekly')
    expect(renamed.ok).toBe(true)
    expect(useStudioStore.getState().savedSearches.map((entry) => entry.name)).toEqual(['Weekly', 'B'])
    expect(useStudioStore.getState().renameSavedSearch(first.saved.id, 'B')).toEqual({
      ok: false,
      reason: 'name-taken',
    })
  })

  it('removes only the collection — the notes it matched are untouched', () => {
    const entity = makeEntity({ id: 'e-1', name: 'Research note' })
    resetStore({ entities: [entity], claims: [], chat: [], entityHistory: [{ entities: [entity], claims: [] }] })
    const result = useStudioStore.getState().addSavedSearch(input('Research'))
    if (!result.ok) throw new Error('fixture failed')
    expect(useStudioStore.getState().removeSavedSearch(result.saved.id)).toBe(true)
    expect(useStudioStore.getState().savedSearches).toHaveLength(0)
    expect(useStudioStore.getState().entities).toEqual([entity])
    expect(useStudioStore.getState().removeSavedSearch(result.saved.id)).toBe(false)
  })

  it('keeps collections across a plain import and a backup restore replaces them', () => {
    useStudioStore.getState().addSavedSearch(input('Existing'))
    const imported = [makeEntity({ id: 'e-import' })]
    useStudioStore.getState().importData(imported, [])
    expect(useStudioStore.getState().savedSearches).toHaveLength(1)

    const restored = useStudioStore.getState().addSavedSearch(input('From backup'))
    if (!restored.ok) throw new Error('fixture failed')
    useStudioStore.getState().importData(imported, [], { savedSearches: [restored.saved] })
    expect(useStudioStore.getState().savedSearches.map((entry) => entry.name)).toEqual(['From backup'])
  })
})
