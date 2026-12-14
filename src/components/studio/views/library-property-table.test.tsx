import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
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

  it('discloses labeled values below lg, distinguishing missing from empty (#1338)', () => {
    const disclosureColumns: CustomTypeField[] = [
      ...COLUMNS,
      { id: 'location', label: 'Location', kind: 'text' },
    ]
    render(
      <EntityPropertyTable
        entities={[makeEntity({ properties: { status: 'verified', rating: '' } })]}
        startEdit={vi.fn()}
        typeLabel="Source"
        columns={disclosureColumns}
      />,
    )
    const toggle = screen.getByRole('button', { name: 'Show properties, 1 of 3 set' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide properties, 1 of 3 set' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )

    const panel = document.getElementById('property-values-ent-1')
    expect(panel).not.toBeNull()
    if (!panel) return
    // Full values wrap into the panel: present, empty, and missing are distinct.
    expect(within(panel).getByText('verified')).toBeDefined()
    expect(within(panel).getByText('Empty value')).toBeDefined()
    expect(within(panel).getByText('Not set')).toBeDefined()
  })

  it('keeps Open and Show-properties separate and stops disclosure clicks bubbling (#1338)', () => {
    const startEdit = vi.fn()
    render(
      <EntityPropertyTable
        entities={[makeEntity({ properties: { status: 'verified' } })]}
        startEdit={startEdit}
        typeLabel="Source"
        columns={COLUMNS}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Show properties/ }))
    expect(startEdit).not.toHaveBeenCalled()
    const panel = document.getElementById('property-values-ent-1')
    expect(panel).not.toBeNull()
    if (!panel) return
    fireEvent.click(panel)
    expect(startEdit).not.toHaveBeenCalled()
    // The row's own click still opens the editor.
    const row = screen.getByText('Source One').closest('tr')
    expect(row).not.toBeNull()
    if (row) fireEvent.click(row)
    expect(startEdit).toHaveBeenCalledTimes(1)
  })

  it('keys disclosure state by stable entity id (#1338)', () => {
    render(
      <EntityPropertyTable
        entities={[makeEntity({ properties: { status: 'verified' } }), makeEntity({ id: 'ent-2', name: 'Source Two' })]}
        startEdit={vi.fn()}
        typeLabel="Source"
        columns={COLUMNS}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Show properties, 1 of 2 set' }))
    expect(document.getElementById('property-values-ent-1')).not.toBeNull()
    expect(document.getElementById('property-values-ent-2')).toBeNull()
  })

  it('toggles selection from the row without opening in selection mode (#1342)', () => {
    const startEdit = vi.fn()
    const onToggle = vi.fn()
    render(
      <EntityPropertyTable
        entities={[makeEntity()]}
        startEdit={startEdit}
        typeLabel="Source"
        columns={COLUMNS}
        selection={{ selecting: true, selectedIds: new Set(['ent-1']), onToggleSelect: onToggle }}
      />,
    )
    expect(screen.getByRole('checkbox', { name: 'Select Source One' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('row', { name: /Source One/ }))
    expect(onToggle).toHaveBeenCalledWith('ent-1')
    expect(startEdit).not.toHaveBeenCalled()
  })
})
