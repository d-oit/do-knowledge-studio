import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import type * as SharedPrimitives from '../ui/shared-primitives'
import { act, render, screen, fireEvent } from '@testing-library/react'
import type { Claim, GraphNode } from '@/lib/studio/types'
import { findDirectionalNodeId } from '@/lib/studio/graph-keyboard-nav'

vi.mock('lucide-react', () => {
  const I = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    CircleDot: I,
    Circle: I,
    GitFork: I,
    Plus: I,
    Layers: I,
    Focus: I,
    Camera: I,
    GitCompare: I,
    History: I,
    Trash2: I,
    RotateCcw: I,
    RotateCw: I,
    Download: I,
    MoreHorizontal: I,
    HelpCircle: I,
    X: I,
    PanelTopOpen: I,
    Sliders: I,
    PlusCircle: I,
    MinusCircle: I,
    CheckCircle2: I,
    ArrowDownUp: I,
    FileText: I,
    FileJson: I,
    FileCode: I,
    FileArchive: I,
    FileLock: I,
    Filter: I,
    Route: I,
    BookmarkPlus: I,
    Play: I,
  }
})

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('../ui/shared-primitives', async () => {
  // Keep the real view chrome (container, hero header, empty state): the empty
  // state's create action is part of what these tests assert.
  const actual = await vi.importActual<typeof SharedPrimitives>('../ui/shared-primitives')
  return {
    ...actual,
    ToggleButtonGroup: ({ children, label }: { children?: ReactNode; label?: string }) => (
      <div data-testid="toggle-button-group" aria-label={label}>{children}</div>
    ),
    Divider: () => <hr data-testid="divider" />,
  }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const labelSentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/graph', async (importOriginal) => {
  // Sentinel overrides prove the canvas names come from the catalog rather
  // than inline English (plan 264 #21). Only the one test that sets `active`
  // sees them; every other test keeps real English.
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/graph')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'graph.canvas.ariaLabel': 'CATALOG CANVAS LABEL',
    'graph.canvas.imageLabel': (...args: string[]) => `CATALOG GRAPH ${args.join('/')}`,
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = labelSentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

const mocks = vi.hoisted(() => ({
  selectEntity: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  deleteEntity: vi.fn(),
  startNew: vi.fn(),
  saveGraphView: vi.fn(),
  deleteGraphView: vi.fn(),
}))

const mockEntities = [
  {
    id: 'ent-1',
    name: 'Test Entity',
    type: 'note' as const,
    description: 'desc',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [{ targetId: 'ent-2', relation: 'related' }],
  },
  {
    id: 'ent-2',
    name: 'Linked Entity',
    type: 'concept' as const,
    description: 'desc',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
  {
    id: 'ent-3',
    name: 'Unrelated Entity',
    type: 'person' as const,
    description: 'desc',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
]

let currentEntities = mockEntities
let currentSelectedEntityId: string | null = null
let currentClaims: Claim[] = []

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({
        entities: currentEntities,
        claims: currentClaims,
        graphViews: [],
        saveGraphView: mocks.saveGraphView,
        deleteGraphView: mocks.deleteGraphView,
        selectedEntityId: currentSelectedEntityId,
        selectEntity: mocks.selectEntity,
        startNew: mocks.startNew,
        undo: mocks.undo,
        redo: mocks.redo,
        deleteEntity: mocks.deleteEntity,
        entityHistory: [[]],
        historyIndex: 0,
      }),
    {
      getState: () => ({
        deleteEntity: mocks.deleteEntity,
      }),
    },
  ),
}))

import { GraphView } from './graph-view'
import { BASE_CANVAS_HEIGHT, BASE_CANVAS_WIDTH } from '@/lib/studio/graph-viewport'

describe('GraphView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentEntities = mockEntities
    currentSelectedEntityId = null
    currentClaims = []
  })

  it('takes the canvas accessible names from the catalog (plan 264 #21)', () => {
    labelSentinels.active = true
    try {
      render(<GraphView />)
      // The focusable canvas and the rendered image both name themselves from
      // the message catalog, with live counts passed as arguments.
      expect(screen.getByRole('application', { name: 'CATALOG CANVAS LABEL' })).toBeDefined()
      expect(screen.getByRole('img', { name: /^CATALOG GRAPH \d+\/\d+$/ })).toBeDefined()
    } finally {
      labelSentinels.active = false
    }
  })

  it('renders graph container with SVG', () => {
    render(<GraphView />)
    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    expect(svg).toBeDefined()
  })

  it('renders layout toolbar buttons', () => {
    render(<GraphView />)
    expect(screen.getByText('force')).toBeDefined()
    expect(screen.getByText('circular')).toBeDefined()
    expect(screen.getByText('hierarchical')).toBeDefined()
  })

  it('renders focus neighborhood button', () => {
    render(<GraphView />)
    expect(screen.getByLabelText('Focus neighborhood')).toBeDefined()
  })

  it('renders the verified-only toggle off by default', () => {
    render(<GraphView />)
    const toggle = screen.getByLabelText('Verified only')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(toggle.tagName).toBe('BUTTON')
  })

  it('narrows the canvas to verified entities when the toggle is on', () => {
    // ent-1 is the only entity with a verified claim; ent-2 links to it.
    currentClaims = [
      {
        id: 'c1',
        entityId: 'ent-1',
        statement: 'backed',
        confidence: 0.8,
        verification: 'verified',
      },
      {
        id: 'c2',
        entityId: 'ent-3',
        statement: 'unbacked',
        confidence: 0.5,
        verification: 'unverified',
      },
    ]
    render(<GraphView />)
    expect(screen.getByText(/3 nodes · 1 edges/)).toBeDefined()

    fireEvent.click(screen.getByLabelText('Verified only'))

    expect(screen.getByLabelText('Verified only')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/1 nodes · 0 edges/)).toBeDefined()
  })

  it('restores the unfiltered canvas when the toggle is switched off', () => {
    currentClaims = [
      {
        id: 'c1',
        entityId: 'ent-1',
        statement: 'backed',
        confidence: 0.8,
        verification: 'verified',
      },
    ]
    render(<GraphView />)
    const toggle = screen.getByLabelText('Verified only')
    fireEvent.click(toggle)
    expect(screen.getByText(/1 nodes · 0 edges/)).toBeDefined()

    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText(/3 nodes · 1 edges/)).toBeDefined()
  })

  it('renders undo and redo buttons behind More controls', () => {
    render(<GraphView />)
    fireEvent.click(screen.getByLabelText('More controls'))
    expect(screen.getByLabelText('Undo')).toBeDefined()
    expect(screen.getByLabelText('Redo')).toBeDefined()
  })

  it('renders export PNG button behind More controls', () => {
    render(<GraphView />)
    fireEvent.click(screen.getByLabelText('More controls'))
    expect(screen.getByLabelText('Export PNG')).toBeDefined()
  })

  it('shows node and edge count', () => {
    render(<GraphView />)
    expect(screen.getByText(/3 nodes · 1 edges/)).toBeDefined()
  })

  it('renders entity type legend', () => {
    render(<GraphView />)
    expect(screen.getByText('Entity types')).toBeDefined()
  })

  it('handles empty entity list with overlay', () => {
    currentEntities = []
    render(<GraphView />)
    expect(screen.getByText('Nothing to graph yet')).toBeDefined()
  })

  it('empty state create action starts a new entity', () => {
    currentEntities = []
    render(<GraphView />)
    fireEvent.click(screen.getByRole('button', { name: 'Create entity' }))
    expect(mocks.startNew).toHaveBeenCalledOnce()
  })

  it('renders graph toolbar', () => {
    render(<GraphView />)
    expect(screen.getByRole('toolbar', { name: 'Graph controls' })).toBeDefined()
  })

  it('renders save snapshot button', () => {
    render(<GraphView />)
    expect(screen.getByLabelText('Save snapshot')).toBeDefined()
  })

  it('toggles More controls disclosure and updates ARIA attributes', () => {
    render(<GraphView />)
    const more = screen.getByLabelText('More controls')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).not.toHaveAttribute('aria-controls')
    expect(screen.queryByLabelText('Export PNG')).toBeNull()

    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    const controlsId = more.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()
    expect(document.getElementById(controlsId!)).not.toBeNull()
    expect(screen.getByLabelText('Export PNG')).toBeDefined()

    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).not.toHaveAttribute('aria-controls')
    expect(screen.queryByLabelText('Export PNG')).toBeNull()
  })

  it('graph container is keyboard focusable with role application', () => {
    render(<GraphView />)
    const container = screen.getByRole('application', { name: /graph canvas/i })
    expect(container).toBeDefined()
    expect(container).toHaveAttribute('tabIndex', '0')
  })

  it('keeps a single tab stop across the rendered nodes', () => {
    render(<GraphView />)
    const nodes = Array.from(document.querySelectorAll('svg g[role="button"]'))
    expect(nodes.length).toBeGreaterThan(1)

    const tabbable = nodes.filter((node) => node.getAttribute('tabindex') === '0')
    expect(tabbable).toHaveLength(1)
    expect(nodes.filter((node) => node.getAttribute('tabindex') === '-1')).toHaveLength(
      nodes.length - 1,
    )
  })

  it('moves roving focus to the node in the pressed direction without panning', () => {
    render(<GraphView />)
    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    const nodes = Array.from(svg.querySelectorAll<SVGGElement>('g[role="button"]'))
    const position = (element: SVGGElement): GraphNode => {
      const match = /translate\(([-\d.]+), ([-\d.]+)\)/.exec(
        element.getAttribute('transform') ?? '',
      )
      return {
        id: element.dataset.nodeId ?? '',
        label: '',
        type: 'note',
        x: Number(match?.[1] ?? 0),
        y: Number(match?.[2] ?? 0),
      }
    }
    const graphNodes = nodes.map(position)
    const first = nodes.find((node) => node.getAttribute('tabindex') === '0')
    expect(first).toBeDefined()
    first?.focus()
    const currentId = first?.dataset.nodeId ?? ''

    // Pick a direction that has a node in it, so the assertion is not vacuous.
    const direction = (['right', 'down', 'left', 'up'] as const).find(
      (candidate) => findDirectionalNodeId(graphNodes, currentId, candidate) !== null,
    )
    expect(direction).toBeDefined()
    const expectedId = findDirectionalNodeId(graphNodes, currentId, direction ?? 'right')
    expect(expectedId).not.toBeNull()

    const viewBoxBefore = svg.getAttribute('viewBox')
    fireEvent.keyDown(first as SVGGElement, { key: `Arrow${direction?.[0].toUpperCase()}${direction?.slice(1)}` })

    // A node key must not reach the canvas, which pans on arrows.
    expect(svg.getAttribute('viewBox')).toBe(viewBoxBefore)
    const tabbable = nodes.filter((node) => node.getAttribute('tabindex') === '0')
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]?.dataset.nodeId).toBe(expectedId)
    expect(document.activeElement).toBe(tabbable[0])
  })

  it('arrow keys pan the graph viewBox', () => {
    render(<GraphView />)
    const container = screen.getByRole('application', { name: /graph canvas/i })
    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    const initialViewBox = svg.getAttribute('viewBox')
    fireEvent.keyDown(container, { key: 'ArrowRight' })
    const afterViewBox = svg.getAttribute('viewBox')
    expect(afterViewBox).not.toBe(initialViewBox)
  })

  it('clamps arrow-key panning at the pan bound instead of drifting without limit', () => {
    render(<GraphView />)
    const container = screen.getByRole('application', { name: /graph canvas/i })
    const svg = screen.getByRole('img', { name: /knowledge graph/i })

    // 30 units per press; 200 presses push 6000 units, beyond every bound.
    act(() => {
      for (let i = 0; i < 200; i++) {
        fireEvent.keyDown(container, { key: 'ArrowLeft' })
      }
    })
    const boundedViewBox = svg.getAttribute('viewBox')

    // Once the bound is reached, further presses must not move the canvas.
    act(() => {
      for (let i = 0; i < 50; i++) {
        fireEvent.keyDown(container, { key: 'ArrowLeft' })
      }
    })
    expect(svg.getAttribute('viewBox')).toBe(boundedViewBox)
  })

  it('Home key resets pan and zoom', () => {
    render(<GraphView />)
    const container = screen.getByRole('application', { name: /graph canvas/i })
    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    // Pan first
    fireEvent.keyDown(container, { key: 'ArrowRight' })
    const pannedViewBox = svg.getAttribute('viewBox')
    // Reset with Home
    fireEvent.keyDown(container, { key: 'Home' })
    const resetViewBox = svg.getAttribute('viewBox')
    expect(resetViewBox).not.toBe(pannedViewBox)
  })

  it('Delete key calls deleteEntity when entity is selected', () => {
    currentSelectedEntityId = 'ent-1'
    render(<GraphView />)
    const container = screen.getByRole('application', { name: /graph canvas/i })
    fireEvent.keyDown(container, { key: 'Delete' })
    expect(mocks.deleteEntity).toHaveBeenCalledWith('ent-1')
  })

  it('Delete key does nothing when no entity is selected', () => {
    currentSelectedEntityId = null
    render(<GraphView />)
    const container = screen.getByRole('application', { name: /graph canvas/i })
    fireEvent.keyDown(container, { key: 'Delete' })
    expect(mocks.deleteEntity).not.toHaveBeenCalled()
  })

  it('suspends canvas shortcuts when dialog keystrokes bubble to the canvas', () => {
    currentSelectedEntityId = 'ent-1'
    render(<GraphView />)

    fireEvent.click(screen.getByLabelText('Save snapshot'))
    fireEvent.click(screen.getByLabelText('Compare revision'))
    expect(screen.getByRole('dialog')).toBeDefined()

    // Dispatch from inside the dialog (its own close control), which is the
    // path a real keystroke takes: React bubbles it up to the canvas handler.
    const dialogClose = screen.getByRole('button', { name: 'Close comparison dialog' })
    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    const beforeViewBox = svg.getAttribute('viewBox')
    fireEvent.keyDown(dialogClose, { key: 'Delete' })
    fireEvent.keyDown(dialogClose, { key: 'ArrowRight' })

    // Delete and pan must not fire behind the modal.
    expect(mocks.deleteEntity).not.toHaveBeenCalled()
    expect(svg.getAttribute('viewBox')).toBe(beforeViewBox)
  })

  it('renders relation label with perpendicular offset and background stroke when an entity is selected', () => {
    currentSelectedEntityId = 'ent-1'
    render(<GraphView />)

    const label = screen.getByText('related')
    expect(label).toBeDefined()
    expect(label.tagName).toBe('text')
    expect(label).toHaveAttribute('stroke', 'var(--background)')
    expect(label).toHaveAttribute('stroke-width', '4')
    expect(label).toHaveAttribute('paint-order', 'stroke fill')

    const x = parseFloat(label.getAttribute('x') || '0')
    const y = parseFloat(label.getAttribute('y') || '0')
    expect(x).not.toBeNaN()
    expect(y).not.toBeNaN()
  })

  it('filters visible nodes correctly when toggling focus neighborhood mode', () => {
    currentSelectedEntityId = 'ent-1'
    render(<GraphView />)

    const focusBtn = screen.getByLabelText('Focus neighborhood')
    fireEvent.click(focusBtn)

    // In focus mode for ent-1, ent-1 and its neighbor ent-2 remain visible;
    // the unrelated ent-3 is filtered out (3 nodes unfiltered -> 2 focused).
    expect(screen.getByText(/2 nodes · 1 edges/)).toBeDefined()
    expect(screen.queryByText('Unrelated Entity')).toBeNull()
  })

  it('grows the canvas past the authored size so a large library stays on it', () => {
    currentEntities = [
      ...mockEntities,
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `new-${i}`,
        name: `Entity new-${i}`,
        type: 'concept' as const,
        description: '',
        content: '',
        tags: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        links: [],
      })),
    ]
    render(<GraphView />)

    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    const [, , width, height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number)

    // The regression: the view hard-coded an 800×560 viewBox while placement
    // spread nodes over a grown band, drawing most of the graph off-canvas.
    expect(width).toBeGreaterThan(BASE_CANVAS_WIDTH)
    expect(height).toBeGreaterThan(BASE_CANVAS_HEIGHT)
  })

  it('keeps the canvas size while focus mode filters nodes', () => {
    currentSelectedEntityId = 'ent-1'
    render(<GraphView />)

    const svg = screen.getByRole('img', { name: /knowledge graph/i })
    const before = svg.getAttribute('viewBox')
    fireEvent.click(screen.getByLabelText('Focus neighborhood'))

    // Focus mode hides nodes; shrinking the canvas under the remaining ones
    // would rescale the graph every time the toggle is used.
    expect(svg.getAttribute('viewBox')).toBe(before)
  })
})
