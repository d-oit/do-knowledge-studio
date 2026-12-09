import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Entity } from '@/lib/studio/types'
import type { CustomTypeField } from '@/lib/studio/custom-types'
import { EntityPropertyTable } from './library-property-table'

const COLUMNS: CustomTypeField[] = [
  { id: 'status', label: 'Status', kind: 'text' },
  { id: 'rating', label: 'Rating', kind: 'number' },
]

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'ent-1',
  name: 'Source One',
  type: 'source',
  description: '',
  content: '',
  tags: [],
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-06-15T00:00:00Z',
  links: [],
  ...overrides,
})

describe('EntityPropertyTable', () => {
  it('renders one column per field with each entity value', () => {
    render(
      <EntityPropertyTable
        entities={[makeEntity({ properties: { status: 'verified', rating: '5' } })]}
        startEdit={vi.fn()}
        typeLabel="Source"
        columns={COLUMNS}
      />,
    )
    expect(screen.getByText('Status')).toBeDefined()
    expect(screen.getByText('Rating')).toBeDefined()
    expect(screen.getByText('verified')).toBeDefined()
    expect(screen.getByText('5')).toBeDefined()
    // The generic table's columns have no place in a per-type view.
    expect(screen.queryByText('Type')).toBeNull()
  })

  it('shows a placeholder glyph for missing values', () => {
    render(
      <EntityPropertyTable
        entities={[makeEntity({ properties: { status: 'draft' } })]}
        startEdit={vi.fn()}
        typeLabel="Source"
        columns={COLUMNS}
      />,
    )
    expect(screen.getByText('draft')).toBeDefined()
    expect(screen.getByText('—')).toBeDefined()
  })

  it('opens the entity from the name-cell button and from a row click', () => {
    const startEdit = vi.fn()
    render(
      <EntityPropertyTable
        entities={[makeEntity()]}
        startEdit={startEdit}
        typeLabel="Source"
        columns={COLUMNS}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Source One' }))
    expect(startEdit).toHaveBeenCalledWith('ent-1')
    const row = screen.getByText('Source One').closest('tr')
    expect(row).not.toBeNull()
    if (row) fireEvent.click(row)
    expect(startEdit).toHaveBeenCalledTimes(2)
  })
})
