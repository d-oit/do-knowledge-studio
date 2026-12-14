import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Entity } from '@/lib/studio/types'

vi.mock('framer-motion', () => ({
  motion: {
    button: ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <button {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)}>{children}</button>
    ),
    div: ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    FileText: Icon,
    Lightbulb: Icon,
    User: Icon,
    FolderKanban: Icon,
    Clock: Icon,
    CheckIcon: Icon,
  }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => false,
}))

type VirtualItemLike = { key: string; index: number; start: number; size: number }
type VirtualizerLike = {
  getVirtualItems: () => VirtualItemLike[]
  getTotalSize: () => number
  measureElement: (node: Element) => void
}

/** Controlled return values for the mocked useVirtualizer (per-test). */
const mockVirtualizerState = {
  items: [] as VirtualItemLike[],
  totalSize: 0,
}

const mockUseVirtualizer = vi.fn<(options: object) => VirtualizerLike>()

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (...args: unknown[]) => mockUseVirtualizer(...(args as [object])),
}))

/** jsdom reports 0 for clientHeight; flip this to force the measurable path. */
let mockClientHeight = 0

beforeAll(() => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => mockClientHeight,
  })
  return () => {
    if (original) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', original)
    } else {
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
    }
  }
})

const makeEntity = (i: number): Entity => ({
  id: `ent-${i}`,
  name: `Entity ${i}`,
  type: 'note',
  description: `Description ${i}`,
  content: '',
  tags: ['tag'],
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-06-15T00:00:00Z',
  links: [],
})

const makeEntities = (count: number): Entity[] => Array.from({ length: count }, (_, i) => makeEntity(i))

import { EntityGrid, EntityTable } from './library-entities'
import { shouldVirtualize } from './library-virtualization'

describe('shouldVirtualize', () => {
  it('requires both a measurable container and a large list', () => {
    expect(shouldVirtualize(false, 1000)).toBe(false)
    expect(shouldVirtualize(true, 64)).toBe(false)
    expect(shouldVirtualize(true, 65)).toBe(true)
  })
})

describe('EntityGrid', () => {
  beforeEach(() => {
    mockClientHeight = 0
    mockVirtualizerState.items = []
    mockVirtualizerState.totalSize = 0
    mockUseVirtualizer.mockReturnValue({
      getVirtualItems: () => mockVirtualizerState.items,
      getTotalSize: () => mockVirtualizerState.totalSize,
      measureElement: () => undefined,
    })
  })

  it('renders all cards eagerly when the container is not measurable (jsdom)', () => {
    render(<EntityGrid entities={makeEntities(2)} startEdit={vi.fn()} />)
    expect(screen.getByText('Entity 0')).toBeDefined()
    expect(screen.getByText('Entity 1')).toBeDefined()
  })

  it('renders only windowed rows when virtualization is active', () => {
    const entities = makeEntities(100)
    mockClientHeight = 600
    mockVirtualizerState.items = [
      { key: 'row-10', index: 10, start: 1500, size: 150 },
      { key: 'row-11', index: 11, start: 1650, size: 150 },
    ]
    mockVirtualizerState.totalSize = 15000

    const { container } = render(<EntityGrid entities={entities} startEdit={vi.fn()} />)

    // Only the windowed entities exist in the DOM.
    expect(screen.getByText('Entity 10')).toBeDefined()
    expect(screen.getByText('Entity 11')).toBeDefined()
    expect(screen.queryByText('Entity 0')).toBeNull()
    expect(screen.queryByText('Entity 99')).toBeNull()

    // The spacer tracks the full virtual height.
    const spacer = container.querySelector('div.relative')
    expect(spacer).not.toBeNull()
    expect((spacer as HTMLElement).style.height).toBe('15000px')

    // The virtualizer is wired with the correct row count and overscan.
    expect(mockUseVirtualizer).toHaveBeenCalledWith(
      expect.objectContaining({ count: 100, overscan: 8, estimateSize: expect.any(Function) }),
    )
  })
})

describe('EntityTable', () => {
  beforeEach(() => {
    mockClientHeight = 0
    mockVirtualizerState.items = []
    mockVirtualizerState.totalSize = 0
    mockUseVirtualizer.mockReturnValue({
      getVirtualItems: () => mockVirtualizerState.items,
      getTotalSize: () => mockVirtualizerState.totalSize,
      measureElement: () => undefined,
    })
  })

  it('renders all rows eagerly when the container is not measurable (jsdom)', () => {
    render(<EntityTable entities={makeEntities(2)} startEdit={vi.fn()} />)
    const rows = screen.getAllByRole('row')
    // Header row + 2 body rows; the open action lives on a real button (#861).
    expect(rows).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: /Open Entity/ })).toHaveLength(2)
  })

  it('exposes native table semantics instead of link rows (#861)', () => {
    render(<EntityTable entities={makeEntities(1)} startEdit={vi.fn()} />)
    expect(screen.queryByRole('link')).toBeNull()
    // Cell content is exposed to screen readers — no aria-label override.
    const row = screen.getByRole('row', { name: /Entity 0/ })
    expect(row).toBeDefined()
    expect(row.hasAttribute('aria-label')).toBe(false)
  })

  it('opens the entity from the name-cell button and from a row click', () => {
    const startEdit = vi.fn()
    render(<EntityTable entities={makeEntities(1)} startEdit={startEdit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open Entity 0' }))
    expect(startEdit).toHaveBeenCalledTimes(1)
    expect(startEdit).toHaveBeenCalledWith('ent-0')
    // The row click stays as a mouse affordance.
    fireEvent.click(screen.getByRole('row', { name: /Entity 0/ }))
    expect(startEdit).toHaveBeenCalledTimes(2)
  })

  it('renders only windowed rows with absolute positioning when virtualized', () => {
    const entities = makeEntities(100)
    mockClientHeight = 600
    mockVirtualizerState.items = [
      { key: 'row-10', index: 10, start: 560, size: 56 },
      { key: 'row-11', index: 11, start: 616, size: 56 },
    ]
    mockVirtualizerState.totalSize = 5600

    const { container } = render(<EntityTable entities={entities} startEdit={vi.fn()} />)

    const allRows = screen.getAllByRole('row')
    // Header row is not windowed; body rows carry the virtual index.
    const rows = allRows.filter((r) => (r as HTMLElement).dataset.index !== undefined)
    expect(rows).toHaveLength(2)
    expect(rows[0].dataset.index).toBe('10')
    expect(rows[1].dataset.index).toBe('11')
    expect(screen.queryByText('Entity 0')).toBeNull()

    // Windowed rows are absolutely positioned by their virtual offset.
    expect((rows[0] as HTMLElement).style.transform).toBe('translateY(560px)')

    // The tbody acts as the spacer for the full virtual height.
    const tbody = container.querySelector('tbody')
    expect((tbody as HTMLElement).style.height).toBe('5600px')
    expect((tbody as HTMLElement).style.position).toBe('relative')
  })
})

describe('selection mode (#1342)', () => {
  const startEdit = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockClientHeight = 0
    mockVirtualizerState.items = []
    mockVirtualizerState.totalSize = 0
    mockUseVirtualizer.mockReturnValue({
      getVirtualItems: () => mockVirtualizerState.items,
      getTotalSize: () => mockVirtualizerState.totalSize,
      measureElement: () => undefined,
    })
  })

  it('renders checkbox cells and non-navigating rows while selecting', () => {
    const onToggle = vi.fn()
    const { container } = render(
      <EntityTable
        entities={makeEntities(2)}
        startEdit={startEdit}
        selection={{ selecting: true, selectedIds: new Set(['ent-0']), onToggleSelect: onToggle }}
      />,
    )
    expect(container.querySelector('table')?.getAttribute('class')).toBeDefined()
    const checked = screen.getByRole('checkbox', { name: 'Select Entity 0' })
    expect(checked.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('checkbox', { name: 'Select Entity 1' }).getAttribute('aria-checked')).toBe('false')
    // No nested open button while selecting.
    expect(screen.queryByRole('button', { name: /Open Entity/ })).toBeNull()
    // Row click toggles selection and never opens the editor.
    fireEvent.click(screen.getByRole('row', { name: /Entity 1/ }))
    expect(onToggle).toHaveBeenCalledWith('ent-1')
    expect(startEdit).not.toHaveBeenCalled()
    // Checkbox click toggles exactly once — the row click is suppressed.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Entity 0' }))
    expect(onToggle).toHaveBeenCalledTimes(2)
    expect(onToggle).toHaveBeenLastCalledWith('ent-0')
  })

  it('selection survives a virtualized unmount/remount (scroll)', () => {
    const selected = new Set(['ent-3'])
    // Above the 64-entity threshold so the windowed path is active.
    const entities = makeEntities(100)
    mockClientHeight = 600
    mockVirtualizerState.totalSize = 1120
    mockVirtualizerState.items = [
      { key: 'row-0', index: 0, start: 0, size: 56 },
      { key: 'row-1', index: 1, start: 56, size: 56 },
    ]
    const selection = { selecting: true, selectedIds: selected, onToggleSelect: () => {} }
    const { rerender } = render(
      <EntityTable entities={entities} startEdit={startEdit} selection={selection} />,
    )
    // Window [0..1]: Entity 3 is scrolled out and not mounted.
    expect(screen.queryByRole('checkbox', { name: 'Select Entity 3' })).toBeNull()
    // "Scroll": the virtualizer now reports the window containing Entity 3.
    mockVirtualizerState.items = [
      { key: 'row-3', index: 3, start: 168, size: 56 },
      { key: 'row-4', index: 4, start: 224, size: 56 },
    ]
    rerender(<EntityTable entities={entities} startEdit={startEdit} selection={selection} />)
    const remounted = screen.getByRole('checkbox', { name: 'Select Entity 3' })
    expect(remounted.getAttribute('aria-checked')).toBe('true')
  })
})
