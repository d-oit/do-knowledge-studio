import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Announcer } from '@/lib/a11y/announcer'
import {
  libraryViewState,
  mockApplyBulkTagChange,
  mockClearBulkSelection,
  mockSetBulkSelectedIds,
  mockUndo,
  mockSetBulkSelectionActive,
  mockStartEdit,
  mockToggleBulkSelectedId,
  resetLibraryViewMocks,
} from './library-view.test-helpers'
import { LibraryBulkActionBar, LibrarySelectionToggle } from './library-bulk-tagging'
import { LibraryView } from './library-view'
import { indexEntitiesById, planBulkTagChange } from '@/lib/studio/bulk-tagging'

// Wrap the real planner/index so the prebuilt-index wiring can be asserted
// without changing behavior for the other tests.
vi.mock('@/lib/studio/bulk-tagging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/studio/bulk-tagging')>()
  return {
    ...actual,
    indexEntitiesById: vi.fn(actual.indexEntitiesById),
    planBulkTagChange: vi.fn(actual.planBulkTagChange),
  }
})

const mockedIndexEntitiesById = vi.mocked(indexEntitiesById)
const mockedPlanBulkTagChange = vi.mocked(planBulkTagChange)

const BAR_PROPS = {
  visibleIds: ['ent-1', 'ent-2'],
  filteredIds: ['ent-1', 'ent-2'],
}

const renderBar = () =>
  render(
    <Announcer>
      <LibraryBulkActionBar {...BAR_PROPS} />
    </Announcer>,
  )

describe('LibrarySelectionToggle', () => {
  beforeEach(resetLibraryViewMocks)

  it('is labelled and flips the mode through the store', () => {
    const { rerender } = render(<LibrarySelectionToggle />)
    const toggle = screen.getByRole('button', { name: 'Select records' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    expect(mockSetBulkSelectionActive).toHaveBeenCalledWith(true)
    libraryViewState.bulkSelectionActive = true
    rerender(<LibrarySelectionToggle />)
    expect(screen.getByRole('button', { name: 'Exit selection' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })
})

describe('LibraryBulkActionBar', () => {
  beforeEach(resetLibraryViewMocks)

  it('shows the selected count, visible/cancel actions, and a disabled empty-tag apply', () => {
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    renderBar()
    expect(screen.getByText('1 selected')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Select visible' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined()
    expect(screen.getByText('Will affect 0 records')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Apply tags' }).hasAttribute('disabled')).toBe(true)
  })

  it('select visible selects the rendered page ids', () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: 'Select visible' }))
    expect(mockSetBulkSelectedIds).toHaveBeenCalledWith(['ent-1', 'ent-2'])
  })

  it('cancel exits selection mode', () => {
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mockSetBulkSelectionActive).toHaveBeenCalledWith(false)
  })

  it('previews records that would actually change, not the raw selection', () => {
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    renderBar()
    const input = screen.getByLabelText('Add tag') as HTMLInputElement
    // ent-1 already carries "alpha"; a differently-cased add is a no-op.
    fireEvent.change(input, { target: { value: 'ALPHA' } })
    expect(screen.getByText('Will affect 0 records')).toBeDefined()
    fireEvent.change(input, { target: { value: 'research' } })
    expect(screen.getByText('Will affect 1 record')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'All 2 filtered' }))
    expect(screen.getByText('Will affect 2 records')).toBeDefined()
  })

  it('plans the preview from a prebuilt id index (#1342)', () => {
    libraryViewState.bulkSelectedIds = new Set(['ent-1', 'ent-2'])
    mockedIndexEntitiesById.mockClear()
    mockedPlanBulkTagChange.mockClear()
    const find = vi.spyOn(libraryViewState.currentEntities, 'find')
    renderBar()
    fireEvent.change(screen.getByLabelText('Add tag'), { target: { value: 'research' } })
    // The bar builds the id index itself and feeds it to the planner; the
    // planner must not fall back to a per-id `find` scan over the corpus.
    expect(mockedIndexEntitiesById).toHaveBeenCalledWith(libraryViewState.currentEntities)
    expect(mockedPlanBulkTagChange).toHaveBeenCalled()
    const indexArg = mockedPlanBulkTagChange.mock.calls[0]?.[4]
    expect(indexArg).toBe(mockedIndexEntitiesById.mock.results.at(-1)?.value)
    expect(find).not.toHaveBeenCalled()
    find.mockRestore()
  })

  it('applies through the store once and announces the added outcome', async () => {
    mockApplyBulkTagChange.mockReturnValue({ changedCount: 1, missingCount: 0, skippedCount: 0 })
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    renderBar()
    const input = screen.getByLabelText('Add tag') as HTMLInputElement
    fireEvent.change(input, { target: { value: '  research  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply tags' }))
    expect(mockApplyBulkTagChange).toHaveBeenCalledTimes(1)
    expect(mockApplyBulkTagChange).toHaveBeenCalledWith({
      ids: ['ent-1'],
      tag: '  research  ',
      operation: 'add',
    })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Added tag "research" to 1 record')
    })
    expect(input.value).toBe('')
  })

  it('offers a Library undo after a successful apply and calls the store', async () => {
    mockApplyBulkTagChange.mockImplementation(() => {
      libraryViewState.bulkUndoAvailable = true
      return { changedCount: 1, missingCount: 0, skippedCount: 0 }
    })
    const view = renderBar()
    expect(screen.queryByRole('button', { name: 'Undo tag change' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Add tag'), { target: { value: 'research' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply tags' }))
    // The store sets the flag; the mocked selector does not re-render on its own.
    view.rerender(
      <Announcer>
        <LibraryBulkActionBar {...BAR_PROPS} />
      </Announcer>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo tag change' }))
    expect(mockUndo).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Undid the last tag change')
    })
  })

  it('applies removals with the removed wording', async () => {
    mockApplyBulkTagChange.mockReturnValue({ changedCount: 2, missingCount: 0, skippedCount: 0 })
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag' }))
    const input = screen.getByLabelText('Remove tag') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'alpha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply tags' }))
    expect(mockApplyBulkTagChange).toHaveBeenCalledWith(
      expect.objectContaining({ tag: 'alpha', operation: 'remove' }),
    )
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Removed tag "alpha" from 2 records')
    })
  })

  it('announces a no-op batch without clearing the input', async () => {
    mockApplyBulkTagChange.mockReturnValue({ changedCount: 0, missingCount: 1, skippedCount: 1 })
    renderBar()
    fireEvent.change(screen.getByLabelText('Add tag'), { target: { value: 'research' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply tags' }))
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('No records changed')
    })
    expect((screen.getByLabelText('Add tag') as HTMLInputElement).value).toBe('research')
  })

  it('applies to all filtered ids when that scope is chosen', () => {
    mockApplyBulkTagChange.mockReturnValue({ changedCount: 2, missingCount: 0, skippedCount: 0 })
    renderBar()
    fireEvent.click(screen.getByRole('button', { name: 'All 2 filtered' }))
    fireEvent.change(screen.getByLabelText('Add tag'), { target: { value: 'research' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply tags' }))
    expect(mockApplyBulkTagChange).toHaveBeenCalledWith({
      ids: ['ent-1', 'ent-2'],
      tag: 'research',
      operation: 'add',
    })
  })
})

describe('LibraryView selection mode', () => {
  beforeEach(resetLibraryViewMocks)

  it('renders checkboxes whose row clicks toggle instead of opening', () => {
    libraryViewState.bulkSelectionActive = true
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    render(<LibraryView />)
    expect(screen.getByRole('checkbox', { name: 'Select Alpha Concept' })).toBeDefined()
    expect(screen.getByText('1 selected')).toBeDefined()
    // The card is a <label> for the row checkbox (plan 264, finding 14): real
    // browsers forward card clicks to the checkbox; jsdom does not, so the
    // toggle contract is asserted through the checkbox itself.
    const card = screen.getByText('Alpha Concept').closest('label')
    if (!card) throw new Error('card label not found')
    fireEvent.click(card)
    expect(mockStartEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alpha Concept' }))
    expect(mockToggleBulkSelectedId).toHaveBeenCalledWith('ent-1')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Beta Note' }))
    expect(mockToggleBulkSelectedId).toHaveBeenCalledWith('ent-2')
  })

  it('keeps the selection when only sorting or the layout changes', () => {
    libraryViewState.bulkSelectionActive = true
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    const { rerender } = render(<LibraryView />)
    libraryViewState.currentSortBy = 'name'
    rerender(<LibraryView />)
    libraryViewState.currentViewMode = 'list'
    rerender(<LibraryView />)
    expect(mockClearBulkSelection).not.toHaveBeenCalled()
  })

  it('clears the selection when the result scope changes (#1342)', () => {
    libraryViewState.bulkSelectionActive = true
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    const { rerender } = render(<LibraryView />)
    expect(screen.getByRole('checkbox', { name: 'Select Alpha Concept' })).toBeDefined()
    libraryViewState.currentSearchQuery = 'alpha'
    rerender(<LibraryView />)
    expect(mockClearBulkSelection).toHaveBeenCalledTimes(1)
    libraryViewState.currentTagQuery = 'beta'
    rerender(<LibraryView />)
    expect(mockClearBulkSelection).toHaveBeenCalledTimes(2)
  })

  it('clears the selection when the type, description, or semantic filter changes (#1342)', () => {
    libraryViewState.bulkSelectionActive = true
    libraryViewState.bulkSelectedIds = new Set(['ent-1'])
    const { rerender } = render(<LibraryView />)
    libraryViewState.currentTypeFilter = 'note'
    rerender(<LibraryView />)
    expect(mockClearBulkSelection).toHaveBeenCalledTimes(1)
    libraryViewState.currentHasDescriptionOnly = true
    rerender(<LibraryView />)
    expect(mockClearBulkSelection).toHaveBeenCalledTimes(2)
    libraryViewState.currentSemanticSearchEnabled = true
    rerender(<LibraryView />)
    expect(mockClearBulkSelection).toHaveBeenCalledTimes(3)
  })
})
