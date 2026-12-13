import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import {
  libraryViewState,
  mockEntities,
  mockSetHasDescriptionOnly,
  mockSetSearchQuery,
  mockSetSortBy,
  mockSetSortDir,
  mockSetTagQuery,
  mockSetTypeFilter,
  resetLibraryViewMocks,
} from './library-view.test-helpers'
import { LibraryView } from './library-view'

describe('LibraryView filters', () => {
  beforeEach(resetLibraryViewMocks)

  it('search input exists and has correct placeholder and accessible name', () => {
    render(<LibraryView />)
    expect(screen.getByPlaceholderText('Filter by name, description, or tag…')).toBeDefined()
    const input = screen.getByLabelText('Search library')
    expect(input).toBeDefined()
    expect(input.className).toContain('min-h-touch')
  })

  it('control buttons expose matching tooltips', () => {
    libraryViewState.currentSearchQuery = 'alpha'
    render(<LibraryView />)
    expect(screen.getByRole('button', { name: 'Clear search' })).toHaveAttribute('title', 'Clear search')
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('title', 'Grid view')
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('title', 'List view')
    // While a query ranks by relevance (#1337), the direction toggle is inert
    // and its name says why instead of announcing a direction.
    expect(screen.getByRole('button', { name: /Relevance order is always highest first/ })).toBeDisabled()
  })

  it('updates the search query and clears an active search', () => {
    libraryViewState.currentSearchQuery = 'alpha'
    render(<LibraryView />)
    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'beta' } })
    expect(mockSetSearchQuery).toHaveBeenCalledWith('beta')

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
  })

  it('clears all filters from the no-matches state', () => {
    libraryViewState.currentSearchQuery = 'missing'
    libraryViewState.currentTypeFilter = 'concept'
    libraryViewState.currentTagQuery = 'alpha'
    libraryViewState.currentHasDescriptionOnly = true
    libraryViewState.filteredEntities = []
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }))
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
    expect(mockSetTypeFilter).toHaveBeenCalledWith('all')
    expect(mockSetTagQuery).toHaveBeenCalledWith('')
    expect(mockSetHasDescriptionOnly).toHaveBeenCalledWith(false)
  })

  it('lists custom types in the type filter and selects them', () => {
    libraryViewState.currentCustomTypes = [
      { id: 'source', label: 'Source', tone: 'sky', fields: [{ id: 'status', label: 'Status', kind: 'text' }] },
    ]
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))
    expect(mockSetTypeFilter).toHaveBeenCalledWith('source')
  })

  it('renders the property table when filtered to a fielded custom type', () => {
    libraryViewState.currentCustomTypes = [
      { id: 'source', label: 'Source', tone: 'sky', fields: [{ id: 'status', label: 'Status', kind: 'text' }] },
    ]
    libraryViewState.currentTypeFilter = 'source'
    libraryViewState.currentViewMode = 'list'
    libraryViewState.filteredEntities = [
      {
        ...mockEntities[0],
        id: 'ent-3',
        name: 'Source One',
        type: 'source',
        properties: { status: 'verified' },
      },
    ]
    render(<LibraryView />)
    expect(screen.getByText('Status')).toBeDefined()
    expect(screen.getByText('verified')).toBeDefined()
    expect(screen.queryByText('Tags')).toBeNull()
  })

  it('falls back to the generic table for a custom type without fields', () => {
    libraryViewState.currentCustomTypes = [{ id: 'tag', label: 'Tag', tone: 'sage', fields: [] }]
    libraryViewState.currentTypeFilter = 'tag'
    libraryViewState.currentViewMode = 'list'
    render(<LibraryView />)
    expect(screen.getByText('Tags')).toBeDefined()
  })

  it('changes type, sort, and sort direction controls', () => {
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    expect(mockSetTypeFilter).toHaveBeenCalledWith('note')

    fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), {
      target: { value: 'name' },
    })
    expect(mockSetSortBy).toHaveBeenCalledWith('name')

    // The direction toggle announces what activation will do (#1337): with an
    // ascending browse sort, activating applies descending.
    fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
    expect(mockSetSortDir).toHaveBeenCalledWith('desc')
  })

  it('defaults the search sort to relevance and keeps the browse sort after clearing (#1337)', () => {
    libraryViewState.currentSearchQuery = 'alpha'
    const { rerender } = render(<LibraryView />)
    const sortSelect = screen.getByRole('combobox', { name: 'Sort by' })
    expect(sortSelect).toHaveValue('relevance')

    // Field sorts still exist for the returned matches, and choosing one
    // re-enables the direction toggle without touching the browse preference.
    fireEvent.change(sortSelect, { target: { value: 'name' } })
    expect(sortSelect).toHaveValue('name')
    expect(screen.getByRole('button', { name: 'Sort descending' })).toBeEnabled()
    expect(mockSetSortBy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
    libraryViewState.currentSearchQuery = ''
    rerender(<LibraryView />)
    expect(sortSelect).toHaveValue('updated')
    fireEvent.change(sortSelect, { target: { value: 'created' } })
    expect(mockSetSortBy).toHaveBeenCalledWith('created')
  })

  it('advanced filters disclosure is collapsed by default', () => {
    render(<LibraryView />)
    const toggle = screen.getByRole('button', { name: /Advanced filters/i })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Tag contains')).toBeNull()
  })

  it('opens advanced filters and filters by tag', () => {
    libraryViewState.currentTagQuery = 'alpha'
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: /Advanced filters/i }))
    expect(screen.getByLabelText('Tag contains')).toBeDefined()

    const tagInput = screen.getByLabelText('Tag contains')
    expect(tagInput).toHaveValue('alpha')
    fireEvent.change(tagInput, { target: { value: 'beta' } })
    expect(mockSetTagQuery).toHaveBeenCalledWith('beta')
    expect(screen.getByText('Alpha Concept')).toBeDefined()
    expect(screen.queryByText('Beta Note')).toBeNull()
  })

  it('filters to entities with descriptions when toggled', () => {
    libraryViewState.filteredEntities = [
      mockEntities[0],
      { ...mockEntities[1], description: '' },
    ]
    libraryViewState.currentHasDescriptionOnly = true
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: /Advanced filters/i }))
    const checkbox = screen.getByLabelText('Only show entities with a description')
    expect(checkbox).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(checkbox)
    expect(mockSetHasDescriptionOnly).toHaveBeenCalledWith(false)
    expect(screen.getByText('Alpha Concept')).toBeDefined()
    expect(screen.queryByText('Beta Note')).toBeNull()
  })

  it('shows active-filter badge and clears advanced filters', () => {
    libraryViewState.currentTagQuery = 'alpha'
    const { rerender } = render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: /Advanced filters/i }))

    expect(screen.getByText('1')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Clear advanced filters' }))
    expect(mockSetTagQuery).toHaveBeenCalledWith('')
    expect(mockSetHasDescriptionOnly).toHaveBeenCalledWith(false)

    libraryViewState.currentTagQuery = ''
    rerender(<LibraryView />)
    expect(screen.getByLabelText('Tag contains')).toHaveValue('')
    expect(screen.getByText('Alpha Concept')).toBeDefined()
    expect(screen.getByText('Beta Note')).toBeDefined()
  })
})
