import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import type * as SharedPrimitives from '../ui/shared-primitives'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, initial: _i, animate: _a, transition: _t, exit: _e, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('lucide-react', () => {
  const I = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    BrainCircuit: I,
    Plus: I,
    Trash2: I,
    Edit3: I,
    Undo2: I,
    Redo2: I,
    RefreshCw: I,
    Download: I,
    ChevronRight: I,
    ChevronDown: I,
    Sliders: I,
    FileText: I,
    FileJson: I,
    FileCode: I,
    FileArchive: I,
    FileLock: I,
  }
})

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('../ui/shared-primitives', async () => {
  // Keep the real view chrome: the empty state's create action is exercised here.
  const actual = await vi.importActual<typeof SharedPrimitives>('../ui/shared-primitives')
  return {
    ...actual,
    Divider: () => <hr data-testid="divider" />,
  }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const labelSentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/mindmap', async (importOriginal) => {
  // Sentinel overrides prove the view reads the catalog: an inline English
  // literal would not satisfy these names (plan 264 #21). Only the one test
  // that sets `active` sees them; every other test keeps real English.
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/mindmap')>()
  const overrides: Record<string, string> = {
    'mindmap.tree.ariaLabel': 'CATALOG TREE LABEL',
    'mindmap.node.collapse': 'CATALOG COLLAPSE',
    'mindmap.node.expand': 'CATALOG EXPAND',
    'mindmap.toolbar.rootOption': 'CATALOG ROOT OPTION',
    'mindmap.hint.addChild': 'CATALOG HINT ADD',
    'mindmap.hint.rename': 'CATALOG HINT RENAME',
    'mindmap.hint.delete': 'CATALOG HINT DELETE',
    'mindmap.entity.newChild': 'CATALOG NEW CHILD',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (labelSentinels.active ? overrides[key] : undefined) ?? actual.translate(key as never, ...args),
  }
})

const mockSelectEntity = vi.fn()
const mockSetView = vi.fn()
const mockCommitEntities = vi.fn()
const mockDeleteEntity = vi.fn()
const mockStartNew = vi.fn()
const mockStartEdit = vi.fn()
const mockUndo = vi.fn()
const mockRedo = vi.fn()

const mockEntities = [
  {
    id: 'ent-1',
    name: 'Root Entity',
    type: 'concept' as const,
    description: 'root',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [{ targetId: 'ent-2', relation: 'contains' }],
  },
  {
    id: 'ent-2',
    name: 'Child Entity',
    type: 'note' as const,
    description: 'child',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
]

let currentEntities = mockEntities

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: currentEntities,
      selectEntity: mockSelectEntity,
      setView: mockSetView,
      commitEntities: mockCommitEntities,
      deleteEntity: mockDeleteEntity,
      startEdit: mockStartEdit,
      startNew: mockStartNew,
      undo: mockUndo,
      redo: mockRedo,
      entityHistory: [[]],
      historyIndex: 0,
    }),
}))

import { MindMapView } from './mindmap-view'

describe('MindMapView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentEntities = mockEntities
  })

  it('renders mind map container', () => {
    render(<MindMapView />)
    expect(screen.getByRole('tree', { name: 'Knowledge mind map' })).toBeDefined()
  })

  it('takes the tree name and disclosure labels from the catalog (plan 264 #21)', () => {
    labelSentinels.active = true
    try {
      render(<MindMapView />)
      expect(screen.getByRole('tree', { name: 'CATALOG TREE LABEL' })).toBeDefined()
      // The root is expanded, so its disclosure button shows the collapse label.
      expect(screen.getAllByLabelText('CATALOG COLLAPSE').length).toBeGreaterThan(0)
    } finally {
      labelSentinels.active = false
    }
  })

  it('takes the root option, keyboard hints and new-child name from the catalog (plan 264 #21)', () => {
    labelSentinels.active = true
    try {
      render(<MindMapView />)
      expect(screen.getAllByText(/CATALOG ROOT OPTION/).length).toBeGreaterThan(0)
      expect(screen.getByText(/CATALOG HINT ADD/)).toBeDefined()
      expect(screen.getByText(/CATALOG HINT RENAME/)).toBeDefined()
      expect(screen.getByText(/CATALOG HINT DELETE/)).toBeDefined()
      const item = screen.getByRole('treeitem', { name: /Root Entity/ })
      fireEvent.focus(item)
      fireEvent.keyDown(item, { key: 'Enter', ctrlKey: true })
      expect(mockCommitEntities).toHaveBeenCalledWith([
        expect.objectContaining({ name: 'CATALOG NEW CHILD' }),
        expect.anything(),
      ])
    } finally {
      labelSentinels.active = false
    }
  })

  it('renders toolbar with controls', () => {
    render(<MindMapView />)
    expect(screen.getByRole('toolbar', { name: 'Mind map controls' })).toBeDefined()
  })

  it('renders root entity selector', () => {
    render(<MindMapView />)
    expect(screen.getByLabelText('Root entity')).toBeDefined()
  })

  it('renders depth slider', () => {
    render(<MindMapView />)
    expect(screen.getByLabelText('Tree depth')).toBeDefined()
  })

  it('renders keyboard hint bar', () => {
    render(<MindMapView />)
    expect(screen.getByText(/add child/)).toBeDefined()
    expect(screen.getByText(/rename/)).toBeDefined()
    expect(screen.getByText(/delete/)).toBeDefined()
  })

  it('renders toolbar action buttons', () => {
    render(<MindMapView />)
    expect(screen.getByLabelText('Add child')).toBeDefined()
    expect(screen.getByLabelText('Rename')).toBeDefined()
    expect(screen.getByLabelText('Delete')).toBeDefined()
    expect(screen.getByLabelText('Undo')).toBeDefined()
    expect(screen.getByLabelText('Redo')).toBeDefined()
    expect(screen.getByLabelText('Sync')).toBeDefined()
    expect(screen.getByLabelText('Export PNG')).toBeDefined()
  })

  it('renders compact toggle', () => {
    render(<MindMapView />)
    expect(screen.getByText('Compact')).toBeDefined()
  })

  it('shows root entity in summary', () => {
    render(<MindMapView />)
    const matches = screen.getAllByText(/Root: Root Entity/)
    expect(matches.length).toBeGreaterThanOrEqual(1)
  })

  it('shows empty state when no entities', () => {
    currentEntities = []
    render(<MindMapView />)
    expect(screen.getByText(/Add entities with links to build a mind map/)).toBeDefined()
    expect(screen.getByText('No data')).toBeDefined()
  })

  it('empty state create action starts a new entity', () => {
    currentEntities = []
    render(<MindMapView />)
    fireEvent.click(screen.getByRole('button', { name: 'Create entity' }))
    expect(mockStartNew).toHaveBeenCalledOnce()
  })

  it('renders tree items for entities', () => {
    render(<MindMapView />)
    expect(screen.getByText('Root Entity')).toBeDefined()
    expect(screen.getByText('Child Entity')).toBeDefined()
  })

  it('unmodified Enter on a treeitem navigates to the editor', () => {
    render(<MindMapView />)
    const item = screen.getByRole('treeitem', { name: /Root Entity/ })
    fireEvent.focus(item)
    fireEvent.keyDown(item, { key: 'Enter' })
    expect(mockSelectEntity).toHaveBeenCalledWith('ent-1')
    expect(mockSetView).toHaveBeenCalledWith('editor')
  })

  it('Ctrl+Enter on a treeitem adds a child without navigating to the editor', () => {
    render(<MindMapView />)
    const item = screen.getByRole('treeitem', { name: /Root Entity/ })
    fireEvent.focus(item)
    fireEvent.keyDown(item, { key: 'Enter', ctrlKey: true })
    // The canvas-level shortcut commits the child…
    expect(mockCommitEntities).toHaveBeenCalledOnce()
    // …and the treeitem must not also navigate to the editor (finding 6).
    expect(mockSetView).not.toHaveBeenCalledWith('editor')
    expect(mockSelectEntity).not.toHaveBeenCalled()
  })

  it('Cmd+Enter on a treeitem adds a child without navigating to the editor', () => {
    render(<MindMapView />)
    const item = screen.getByRole('treeitem', { name: /Root Entity/ })
    fireEvent.focus(item)
    fireEvent.keyDown(item, { key: 'Enter', metaKey: true })
    expect(mockCommitEntities).toHaveBeenCalledOnce()
    expect(mockSetView).not.toHaveBeenCalledWith('editor')
  })

  it('Shift+ArrowDown still moves focus (shift is not swallowed by the modifier guard)', () => {
    render(<MindMapView />)
    const first = screen.getByRole('treeitem', { name: /Root Entity/ })
    const second = screen.getByRole('treeitem', { name: /Child Entity/ })
    fireEvent.focus(first)
    fireEvent.keyDown(first, { key: 'ArrowDown', shiftKey: true })
    expect(document.activeElement).toBe(second)
  })
})
