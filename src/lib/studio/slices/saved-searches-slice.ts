/**
 * Saved collections slice (ADR 060; filter model #1137, wiring #1341).
 *
 * Collections are durable user data like saved graph views: they live in the
 * store envelope next to the corpus, ride backups, and never touch the
 * corpus itself — removing one only forgets the filter, never the notes it
 * matched. Saving is not undoable: the undo history covers the corpus, not
 * filter bookmarks.
 */
import {
  addSavedSearchToList,
  removeSavedSearchFromList,
  renameSavedSearchInList,
  type SavedSearchInput,
} from '../saved-searches'
import type { StudioState } from '../store-types'
import type { StudioSlice } from './slice-types'

/** Keys owned by the saved-collections slice. */
export type SavedSearchesSlice = Pick<
  StudioState,
  'savedSearches' | 'addSavedSearch' | 'renameSavedSearch' | 'removeSavedSearch'
>

/** Builds the saved-collections slice of the studio store. */
export const createSavedSearchesSlice: StudioSlice<SavedSearchesSlice> = (set, get) => ({
  savedSearches: [],

  addSavedSearch: (input: SavedSearchInput) => {
    const result = addSavedSearchToList(get().savedSearches, input)
    if (result.ok) set({ savedSearches: result.searches })
    return result
  },

  renameSavedSearch: (id: string, name: string) => {
    const result = renameSavedSearchInList(get().savedSearches, id, name)
    if (result.ok) set({ savedSearches: result.searches })
    return result
  },

  removeSavedSearch: (id: string) => {
    const current = get().savedSearches
    const next = removeSavedSearchFromList(current, id)
    if (next.length === current.length) return false
    set({ savedSearches: next })
    return true
  },
})
