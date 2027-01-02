import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import {
  libraryViewState,
  mockAddPropertyPredicate,
  mockClearPropertyPredicates,
  mockRemovePropertyPredicate,
  resetLibraryViewMocks,
} from './library-view.test-helpers'
import { LibraryAdvancedFilters } from './library-advanced-filters'
import type { CustomTypeDef } from '@/lib/studio/custom-types'

const PROJECT_TYPE: CustomTypeDef = {
  id: 'project-x',
  label: 'Project',
  tone: 'sky',
  fields: [
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'due', label: 'Due date', kind: 'date' },
  ],
}

const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: /Advanced filters/ }))
}

describe('LibraryAdvancedFilters property predicates', () => {
  beforeEach(resetLibraryViewMocks)

  it('lists one control per field of the active custom type', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    render(<LibraryAdvancedFilters />)
    openPanel()
    expect(screen.getByLabelText('Status operator')).toBeDefined()
    expect(screen.getByLabelText('Due date operator')).toBeDefined()
    // A field the active type does not declare is never offered.
    expect(screen.queryByLabelText('Priority operator')).toBeNull()
  })

  it('offers no property controls when no custom type is active', () => {
    render(<LibraryAdvancedFilters />)
    openPanel()
    expect(screen.queryByLabelText('Status operator')).toBeNull()
  })

  it('adds an exact-value predicate from the operator and value inputs', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    render(<LibraryAdvancedFilters />)
    openPanel()
    fireEvent.change(screen.getByLabelText('Status operator'), { target: { value: 'equals' } })
    fireEvent.change(screen.getByLabelText('Status value'), { target: { value: 'unblocked' } })
    expect(mockAddPropertyPredicate).toHaveBeenLastCalledWith({
      field: 'status',
      op: 'equals',
      value: 'unblocked',
    })
  })

  it('removes the predicate when its operator is set back to none', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    libraryViewState.currentPropertyPredicates = [{ field: 'status', op: 'equals', value: 'blocked' }]
    render(<LibraryAdvancedFilters />)
    openPanel()
    fireEvent.change(screen.getByLabelText('Status operator'), { target: { value: '' } })
    expect(mockRemovePropertyPredicate).toHaveBeenCalledWith('status')
  })

  it('stops filtering when the value box is cleared, instead of keeping the old comparison', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    libraryViewState.currentPropertyPredicates = [{ field: 'status', op: 'equals', value: 'blocked' }]
    render(<LibraryAdvancedFilters />)
    openPanel()
    // Mid-edit the input is blank but the operator is still chosen: the draft is
    // incomplete, so the stored comparison must go rather than keep filtering by
    // a value the user can no longer see.
    fireEvent.change(screen.getByLabelText('Status value'), { target: { value: '' } })
    expect(mockRemovePropertyPredicate).toHaveBeenCalledWith('status')
    expect(mockAddPropertyPredicate).not.toHaveBeenCalled()
  })

  it('fills a due-this-month range from the date preset', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    render(<LibraryAdvancedFilters />)
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Due date this month' }))
    const call = mockAddPropertyPredicate.mock.lastCall?.[0] as {
      field: string
      op: string
      value: string
      valueTo: string
    }
    expect(call.field).toBe('due')
    expect(call.op).toBe('between')
    expect(call.value).toMatch(/^\d{4}-\d{2}-01$/)
    expect(call.valueTo).toMatch(/^\d{4}-\d{2}-(28|29|30|31)$/)
  })

  it('counts property predicates in the active-filter badge', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    libraryViewState.currentPropertyPredicates = [
      { field: 'status', op: 'equals', value: 'unblocked' },
      { field: 'due', op: 'notEmpty' },
    ]
    render(<LibraryAdvancedFilters />)
    const toggle = screen.getByRole('button', { name: /Advanced filters/ })
    expect(within(toggle).getByText('2')).toBeDefined()
  })

  it('explains the predicates a type change removed', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'note'
    libraryViewState.currentDroppedPropertyPredicateFields = ['status']
    render(<LibraryAdvancedFilters />)
    openPanel()
    expect(screen.getByRole('status').textContent).toContain('Status')
  })

  it('clears property predicates with the rest of the advanced filters', () => {
    libraryViewState.currentCustomTypes = [PROJECT_TYPE]
    libraryViewState.currentTypeFilter = 'project-x'
    libraryViewState.currentPropertyPredicates = [{ field: 'status', op: 'empty' }]
    render(<LibraryAdvancedFilters />)
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: /Clear advanced filters/ }))
    expect(mockClearPropertyPredicates).toHaveBeenCalled()
  })
})
