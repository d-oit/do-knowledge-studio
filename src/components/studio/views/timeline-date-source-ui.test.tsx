import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { Claim, Entity } from '@/lib/studio/types'
import type { CustomTypeDef } from '@/lib/studio/custom-types'
import { TimelineView } from './timeline-view'

const mockStartEdit = vi.fn()
const mockSetTypeFilter = vi.fn()
const mockStartNew = vi.fn()
const mockOpenClaimsList = vi.fn()

const PROJECT_TYPE: CustomTypeDef = {
  id: 'project-x',
  label: 'Project',
  tone: 'sky',
  fields: [
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'due', label: 'Due date', kind: 'date' },
  ],
}

interface TimelineState {
  entities: Entity[]
  claims: Claim[]
  typeFilter: string
  customTypes: CustomTypeDef[]
  propertyPredicates: { field: string; op: string; value?: string; valueTo?: string }[]
  tagQuery: string
  hasDescriptionOnly: boolean
}

const state: TimelineState = {
  entities: [],
  claims: [],
  typeFilter: 'project-x',
  customTypes: [PROJECT_TYPE],
  propertyPredicates: [],
  tagQuery: '',
  hasDescriptionOnly: false,
}

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (value: Record<string, unknown>) => unknown) =>
    selector({
      entities: state.entities,
      claims: state.claims,
      startEdit: mockStartEdit,
      startNew: mockStartNew,
      openClaimsList: mockOpenClaimsList,
      typeFilter: state.typeFilter,
      setTypeFilter: mockSetTypeFilter,
      customEntityTypes: state.customTypes,
      propertyPredicates: state.propertyPredicates,
      tagQuery: state.tagQuery,
      hasDescriptionOnly: state.hasDescriptionOnly,
    }),
}))

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Alpha Project',
  type: 'project-x',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-01-05T09:00:00.000Z',
  updatedAt: '2026-02-10T09:00:00.000Z',
  links: [],
  ...overrides,
})

const makeClaim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c1',
  entityId: 'e1',
  statement: 'A claim about Alpha',
  confidence: 0.7,
  verification: 'unverified',
  createdAt: '2026-05-20T12:00:00.000Z',
  ...overrides,
})

const headingText = () => screen.getAllByRole('heading').map((node) => node.textContent ?? '')

describe('TimelineView date source', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.entities = [makeEntity({ properties: { due: '2026-03-15' } })]
    state.claims = []
    state.typeFilter = 'project-x'
    state.customTypes = [PROJECT_TYPE]
    state.propertyPredicates = []
    state.tagQuery = ''
    state.hasDescriptionOnly = false
  })

  it('offers created, updated, and the active type’s date fields', () => {
    render(<TimelineView />)
    const select = screen.getByLabelText('Dates from')
    const options = within(select).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['Created at', 'Updated at', 'Field date: Due date'])
    expect((select as HTMLSelectElement).value).toBe('created')
  })

  it('re-bands entries when the source switches, without mutating the entity', () => {
    const entity = structuredClone(state.entities[0] as Entity)
    render(<TimelineView />)
    // Created at: January band.
    expect(headingText().some((text) => text.includes('January 2026'))).toBe(true)

    fireEvent.change(screen.getByLabelText('Dates from'), { target: { value: 'updated' } })
    expect(headingText().some((text) => text.includes('February 2026'))).toBe(true)
    expect(state.entities[0]).toEqual(entity)

    fireEvent.change(screen.getByLabelText('Dates from'), {
      target: { value: 'property:due' },
    })
    expect(headingText().some((text) => text.includes('March 2026'))).toBe(true)
    expect(state.entities[0]).toEqual(entity)
  })

  it('collects entries the selected date cannot place in an explained group', () => {
    state.entities = [
      makeEntity({ id: 'a', name: 'Dated', properties: { due: '2026-03-15' } }),
      makeEntity({ id: 'b', name: 'Undated' }),
      makeEntity({ id: 'c', name: 'Blank date', properties: { due: '  ' } }),
    ]
    render(<TimelineView />)
    fireEvent.change(screen.getByLabelText('Dates from'), {
      target: { value: 'property:due' },
    })
    const group = screen.getByRole('region', { name: 'Without selected date (2)' })
    expect(within(group).getByRole('button', { name: 'Open Undated to add a date' })).toBeDefined()
    expect(within(group).getByRole('button', { name: 'Open Blank date to add a date' })).toBeDefined()
    // The dated entry is on a band, not in the recovery group.
    expect(within(group).queryByText('Dated')).toBeNull()
  })

  it('keeps claim markers on their own timestamp with a distinct label', () => {
    state.claims = [makeClaim()]
    render(<TimelineView />)
    fireEvent.change(screen.getByLabelText('Dates from'), {
      target: { value: 'property:due' },
    })
    const claimRow = screen.getByRole('button', { name: 'Open A claim about Alpha in editor' })
    expect(within(claimRow).getByText('Claim')).toBeDefined()
    expect(headingText().some((text) => text.includes('May 2026'))).toBe(true)
  })

  it('applies the shared property predicates to timeline entries', () => {
    state.entities = [
      makeEntity({ id: 'a', name: 'Unblocked', properties: { status: 'unblocked', due: '2026-03-15' } }),
      makeEntity({ id: 'b', name: 'Blocked', properties: { status: 'blocked', due: '2026-03-15' } }),
    ]
    state.propertyPredicates = [{ field: 'status', op: 'equals', value: 'unblocked' }]
    render(<TimelineView />)
    expect(screen.getByRole('button', { name: 'Open Unblocked in editor' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Open Blocked in editor' })).toBeNull()
  })

  it('applies the shared tag and description facets to timeline entries', () => {
    state.entities = [
      makeEntity({ id: 'a', name: 'Tagged', tags: ['research'] }),
      makeEntity({ id: 'b', name: 'Untagged' }),
    ]
    state.tagQuery = 'search'
    render(<TimelineView />)
    expect(screen.getByRole('button', { name: 'Open Tagged in editor' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Open Untagged in editor' })).toBeNull()
  })

  it('falls back to created dates when the remembered field is gone', () => {
    const { rerender } = render(<TimelineView />)
    fireEvent.change(screen.getByLabelText('Dates from'), {
      target: { value: 'property:due' },
    })
    expect(headingText().some((text) => text.includes('March 2026'))).toBe(true)

    // The field disappears (its type was edited in another tab) and the view
    // re-renders: the remembered id no longer resolves, so it must announce the
    // fallback rather than show a silently different band.
    state.customTypes = [{ ...PROJECT_TYPE, fields: [{ id: 'status', label: 'Status', kind: 'text' }] }]
    rerender(<TimelineView />)
    const announced = screen.getAllByRole('status').map((node) => node.textContent ?? '').join(' ')
    expect(announced).toContain('no longer available')
    expect(headingText().some((text) => text.includes('January 2026'))).toBe(true)
    expect((screen.getByLabelText('Dates from') as HTMLSelectElement).value).toBe('created')
  })
})
