import { beforeEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import {
  libraryViewState,
  mockAddSavedSearch,
  mockRemoveSavedSearch,
  mockRenameSavedSearch,
  mockSetSearchQuery,
  mockSetSemanticSearchEnabled,
  mockSetTagQuery,
  mockSetTypeFilter,
  mockEntities,
  resetLibraryViewMocks,
} from './library-view.test-helpers'
import { toast } from 'sonner'
import { SavedCollectionsStrip } from './library-saved-collections'
import { createSavedSearch, EMPTY_SAVED_SEARCH_FILTER, type SavedSearch } from '@/lib/studio/saved-searches'

vi.mock('@/lib/studio/saved-searches-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/studio/saved-searches-library')>()
  return { ...actual, computeSavedSearchCounts: vi.fn(actual.computeSavedSearchCounts) }
})

import { computeSavedSearchCounts } from '@/lib/studio/saved-searches-library'

const makeSaved = (overrides: Partial<SavedSearch> = {}): SavedSearch =>
  createSavedSearch({ name: 'Weekly', query: 'ai', ...EMPTY_SAVED_SEARCH_FILTER, ...overrides })

describe('SavedCollectionsStrip', () => {
  beforeEach(resetLibraryViewMocks)

  it('stays collapsed by default and expands on demand', () => {
    render(<SavedCollectionsStrip />)
    const toggle = screen.getByRole('button', { name: /collections/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/No saved collections yet/)).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/No saved collections yet/)).toBeDefined()
  })

  it('saves the active filters under the typed name', () => {
    libraryViewState.currentSearchQuery = 'ai'
    libraryViewState.currentTypeFilter = 'note'
    libraryViewState.currentTagQuery = 'drafting'
    mockAddSavedSearch.mockImplementation((input: { name: string }) => ({
      ok: true,
      saved: makeSaved({ name: input.name }),
      searches: [],
    }))
    render(<SavedCollectionsStrip />)

    fireEvent.click(screen.getByRole('button', { name: /save current filters/i }))
    const nameInput = screen.getByLabelText(/collection name/i)
    fireEvent.change(nameInput, { target: { value: 'Weekly' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!)

    expect(mockAddSavedSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Weekly',
        query: 'ai',
        mode: 'lexical',
        types: ['note'],
        tags: ['drafting'],
        claimStatus: [],
        minConfidence: 0,
        updatedWithinDays: 0,
        hasConflictsOnly: false,
      }),
    )
    expect(toast.success).toHaveBeenCalled()
    expect(screen.queryByLabelText(/collection name/i)).toBeNull()
  })

  it('refuses saving the description-only filter with localized copy', () => {
    libraryViewState.currentHasDescriptionOnly = true
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /save current filters/i }))
    fireEvent.change(screen.getByLabelText(/collection name/i), { target: { value: 'Weekly' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!)

    expect(mockAddSavedSearch).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('description-only'))
  })

  it('surfaces a refused save instead of storing nothing silently', () => {
    mockAddSavedSearch.mockReturnValue({ ok: false, reason: 'limit-reached' })
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /save current filters/i }))
    fireEvent.change(screen.getByLabelText(/collection name/i), { target: { value: 'Weekly' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!)

    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('50 collections'))
  })

  it('renames a collection in place', () => {
    const saved = makeSaved()
    libraryViewState.currentSavedSearches = [saved]
    mockRenameSavedSearch.mockReturnValue({ ok: true, saved: { ...saved, name: 'Monthly' }, searches: [] })
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /collections/i }))

    fireEvent.click(screen.getByRole('button', { name: `Rename ${saved.name}` }))
    const input = screen.getByLabelText(/collection name/i)
    expect((input as HTMLInputElement).value).toBe('Weekly')
    fireEvent.change(input, { target: { value: 'Monthly' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!)

    expect(mockRenameSavedSearch).toHaveBeenCalledWith(saved.id, 'Monthly')
    expect(toast.success).toHaveBeenCalled()
  })

  it('deletes only the collection, never calling a corpus action', () => {
    const saved = makeSaved()
    libraryViewState.currentSavedSearches = [saved]
    mockRemoveSavedSearch.mockReturnValue(true)
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /collections/i }))

    fireEvent.click(screen.getByRole('button', { name: `Delete ${saved.name}` }))
    expect(mockRemoveSavedSearch).toHaveBeenCalledWith(saved.id)
    expect(mockAddSavedSearch).not.toHaveBeenCalled()
    expect(mockRenameSavedSearch).not.toHaveBeenCalled()
  })

  it('applies a collection by writing the Library filter controls', () => {
    const saved = makeSaved({
      query: 'research',
      mode: 'hybrid',
      types: ['note'],
      tags: ['drafting'],
    })
    libraryViewState.currentSavedSearches = [saved]
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /collections/i }))

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(mockSetSearchQuery).toHaveBeenCalledWith('research')
    expect(mockSetSemanticSearchEnabled).toHaveBeenCalledWith(true)
    expect(mockSetTypeFilter).toHaveBeenCalledWith('note')
    expect(mockSetTagQuery).toHaveBeenCalledWith('drafting')
  })

  it('refuses to apply facets the Library filters cannot express', () => {
    const saved = makeSaved({ claimStatus: ['unverified'] })
    libraryViewState.currentSavedSearches = [saved]
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /collections/i }))

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(mockSetSearchQuery).not.toHaveBeenCalled()
    expect(mockSetSemanticSearchEnabled).not.toHaveBeenCalled()
    expect(mockSetTypeFilter).not.toHaveBeenCalled()
    expect(mockSetTagQuery).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Library does not filter on'))
  })

  it('shows the exact-match item count per collection while expanded', () => {
    const saved = makeSaved({ query: '', tags: ['alpha'] })
    libraryViewState.currentSavedSearches = [saved]
    render(<SavedCollectionsStrip />)
    fireEvent.click(screen.getByRole('button', { name: /collections/i }))

    expect(screen.getByText('1 item')).toBeDefined()
  })

  it('computes nothing for a collapsed strip over a populated corpus', () => {
    libraryViewState.currentSavedSearches = [makeSaved()]
    render(<SavedCollectionsStrip />)
    // Collapsed: no row and no count is rendered at all.
    expect(screen.queryByText(/items?/)).toBeNull()
    expect(mockEntities).toHaveLength(2)
  })

  it('computes counts once per expansion and reuses the memo across renders', () => {
    vi.mocked(computeSavedSearchCounts).mockClear()
    libraryViewState.currentSavedSearches = [makeSaved()]
    const { rerender } = render(<SavedCollectionsStrip />)
    // Collapsed: no count computation at all.
    expect(computeSavedSearchCounts).toHaveBeenCalledTimes(0)

    fireEvent.click(screen.getByRole('button', { name: /collections/i }))
    expect(computeSavedSearchCounts).toHaveBeenCalledTimes(1)

    // Same inputs on the next render: the memo holds, no recomputation.
    rerender(<SavedCollectionsStrip />)
    expect(computeSavedSearchCounts).toHaveBeenCalledTimes(1)
  })
})
