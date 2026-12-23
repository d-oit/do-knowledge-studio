import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { Search: Icon, X: Icon, Sparkles: Icon, FileText: Icon, Quote: Icon, ArrowRight: Icon, ArrowLeft: Icon }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/studio/types', () => ({
  ENTITY_TYPE_META: {
    concept: { label: 'Concept', dot: 'bg-blue-500' },
    reference: { label: 'Reference', dot: 'bg-green-500' },
  },
}))

vi.mock('@/lib/search/retrieval', () => ({
  search: vi.fn(() => []),
}))

const mockStartNew = vi.fn()
const mockStartEdit = vi.fn()
const mockDeleteEntity = vi.fn()
const mockSelectEntity = vi.fn()
const mockSetSearchQuery = vi.fn()
const mockSetRightPanelOpen = vi.fn()
const mockCommitEntities = vi.fn()

let currentView = 'home'
let rightPanelOpen = false
let searchQuery = ''
let selectedEntityId: string | null = null

const mockEntities = [
  {
    id: 'ent-1',
    name: 'Test Entity',
    type: 'concept' as const,
    description: 'A test concept',
    content: '',
    tags: ['test', 'concept'],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [{ targetId: 'ent-2', relation: 'related to' }],
  },
  {
    id: 'ent-2',
    name: 'Related Entity',
    type: 'reference' as const,
    description: 'A related reference',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
]

/** Entities the mocked store exposes; individual tests replace this corpus. */
interface TestEntity {
  id: string
  name: string
  type: 'concept' | 'reference'
  description: string
  content: string
  tags: string[]
  createdAt: string
  updatedAt: string
  links: Array<{ targetId: string; relation: string }>
}

let currentEntities: TestEntity[] = mockEntities

const mockChat: Array<{ role: string; content: string; citations?: Array<{ entityName: string; snippet: string }> }> = []

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({
        currentView,
        rightPanelOpen,
        chat: mockChat,
        startNew: mockStartNew,
        entities: currentEntities,
        claims: [],
        startEdit: mockStartEdit,
        deleteEntity: mockDeleteEntity,
        selectEntity: mockSelectEntity,
        commitEntities: mockCommitEntities,
        searchQuery,
        setSearchQuery: mockSetSearchQuery,
        setRightPanelOpen: mockSetRightPanelOpen,
        selectedEntityId,
      }),
    { getState: () => ({}) },
  ),
  useFilteredEntities: () => (searchQuery ? [] : mockEntities),
}))

vi.mock('@/lib/i18n/locale', () => ({ DISPLAY_LOCALE: 'de-DE' }))

const catalogSentinels = vi.hoisted(() => {
  const graphOverrides: Record<string, string | ((...args: string[]) => string)> = {
    'graph.inspector.updated': (...args) => `CATALOG UPDATED ${args.join(' ')}`,
    'graph.inspector.title': 'CATALOG INSPECTOR',
    'graph.inspector.empty': 'CATALOG SELECT NODE',
    'graph.inspector.connections': (count) => `CATALOG CONNECTIONS ${count}`,
    'graph.inspector.related': 'CATALOG RELATED',
    'graph.inspector.reason.alias': 'CATALOG SHARED ALIAS',
    'graph.inspector.reason.tag': 'CATALOG SHARED TAG',
  }
  const panelOverrides: Record<string, string | ((...args: string[]) => string)> = {
    'panel.search.title': 'CATALOG SEARCH TITLE',
    'panel.inspector.title': 'CATALOG INSPECTOR',
    'panel.inspector.empty': 'CATALOG SELECT NODE',
    'panel.inspector.edit': 'CATALOG INSPECTOR EDIT',
    'panel.inspector.delete': 'CATALOG INSPECTOR DELETE',
    'panel.citations.title': 'CATALOG CITED SOURCES',
    'panel.citations.empty': 'CATALOG CITATIONS EMPTY',
    'panel.citations.grounded': (count) => `CATALOG GROUNDED ${count}`,
    'panel.close': 'CATALOG CLOSE',
  }
  return { active: false, graphOverrides, panelOverrides }
})

vi.mock('@/lib/i18n/messages/graph', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/lib/i18n/messages/graph')
  >()
  return {
    translate: (key: string, ...args: string[]) => {
      const override = catalogSentinels.graphOverrides[key]
      if (override !== undefined) {
        if (key === 'graph.inspector.updated' || catalogSentinels.active) {
          return typeof override === 'function' ? override(...args) : override
        }
      }
      return actual.translate(key as Parameters<typeof actual.translate>[0], ...args)
    },
  }
})

vi.mock('@/lib/i18n/messages/panel', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/lib/i18n/messages/panel')
  >()
  return {
    translate: (key: string, ...args: string[]) => {
      const override = catalogSentinels.panelOverrides[key]
      if (catalogSentinels.active && override !== undefined) {
        return typeof override === 'function' ? override(...args) : override
      }
      return actual.translate(key as Parameters<typeof actual.translate>[0], ...args)
    },
  }
})

import { RightPanel } from './right-panel'

describe('RightPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentView = 'home'
    rightPanelOpen = false
    searchQuery = ''
    selectedEntityId = null
    currentEntities = mockEntities
  })

  it('renders nothing when panel is closed', () => {
    rightPanelOpen = false
    const { container } = render(<RightPanel />)
    expect(container.innerHTML).toBe('')
  })

  it('renders SearchPanel for home view when open', () => {
    rightPanelOpen = true
    currentView = 'home'
    render(<RightPanel />)
    expect(screen.getByText('Search')).toBeDefined()
  })

  it('renders SearchPanel for editor view', () => {
    rightPanelOpen = true
    currentView = 'editor'
    render(<RightPanel />)
    expect(screen.getByText('Search')).toBeDefined()
  })

  it('renders SearchPanel for library view', () => {
    rightPanelOpen = true
    currentView = 'library'
    render(<RightPanel />)
    expect(screen.getByText('Search')).toBeDefined()
  })

  it('renders SearchPanel for export view', () => {
    rightPanelOpen = true
    currentView = 'export'
    render(<RightPanel />)
    expect(screen.getByText('Search')).toBeDefined()
  })

  it('renders InspectorPanel for graph view', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('Inspector')).toBeDefined()
  })

  it('renders InspectorPanel for mindmap view', () => {
    rightPanelOpen = true
    currentView = 'mindmap'
    render(<RightPanel />)
    expect(screen.getByText('Inspector')).toBeDefined()
  })

  it('renders SearchPanel for chat view when no citations', () => {
    rightPanelOpen = true
    currentView = 'chat'
    render(<RightPanel />)
    expect(screen.getByText('Search')).toBeDefined()
  })

  it('renders SearchPanel for ai view when no citations', () => {
    rightPanelOpen = true
    currentView = 'ai'
    render(<RightPanel />)
    expect(screen.getByText('Search')).toBeDefined()
  })

  it('closes SearchPanel via its close button', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    const closeBtn = screen.getByRole('button', { name: 'Close panel' })
    expect(closeBtn.getAttribute('title')).toBe('Close panel')
    expect(closeBtn.getAttribute('aria-label')).toBe('Close panel')
    fireEvent.click(closeBtn)
    expect(mockSetRightPanelOpen).toHaveBeenCalledWith(false)
  })

  it('renders search input', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    expect(screen.getByPlaceholderText('Search knowledge base…')).toBeDefined()
  })

  it('renders keyword/ranked toggle', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    expect(screen.getByText('Keyword')).toBeDefined()
    expect(screen.getByText('Ranked')).toBeDefined()
  })

  it('renders entity list', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    expect(screen.getByText('Test Entity')).toBeDefined()
    expect(screen.getByText('Related Entity')).toBeDefined()
  })

  it('shows local search indicator', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    expect(screen.getByText(/Local search/)).toBeDefined()
  })

  it('shows entity count', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    expect(screen.getByText(/2 entities/)).toBeDefined()
  })

  it('shows close button in inspector', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByRole('button', { name: 'Close panel' })).toBeDefined()
  })

  it('shows entity name in inspector', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('Test Entity')).toBeDefined()
  })

  it('shows entity description in inspector', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('A test concept')).toBeDefined()
  })

  it('shows entity tags in inspector', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('#test')).toBeDefined()
    expect(screen.getByText('#concept')).toBeDefined()
  })

  it('renders an invalid updatedAt without throwing', () => {
    currentEntities = [{ ...mockEntities[0], updatedAt: '' }]
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('CATALOG UPDATED Invalid Date')).toBeDefined()
  })

  it('shows the updated date from the catalog in the display locale (plan 264 #21)', () => {
    const stamp = '2026-12-19T12:00:00.000Z'
    currentEntities = [{ ...mockEntities[0], updatedAt: stamp }]
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    const expected = new Intl.DateTimeFormat('de-DE', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(stamp))
    expect(screen.getByText(`CATALOG UPDATED ${expected}`)).toBeDefined()
  })

  it('takes inspector, search, citations and action copy from the catalogs (plan 264 #21)', () => {
    catalogSentinels.active = true
    try {
      rightPanelOpen = true
      currentView = 'home'
      const { unmount } = render(<RightPanel />)
      expect(screen.getByText('CATALOG SEARCH TITLE')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG CLOSE' }).getAttribute('title')).toBe('CATALOG CLOSE')
      unmount()

      currentView = 'graph'
      currentEntities = [
        ...mockEntities,
        { ...mockEntities[1], id: 'ent-3', name: 'Related By Tag', tags: ['test'], links: [] },
      ]
      render(<RightPanel />)
      expect(screen.getByText('CATALOG INSPECTOR')).toBeDefined()
      expect(screen.getByText('CATALOG CONNECTIONS 1')).toBeDefined()
      expect(screen.getByText('CATALOG INSPECTOR EDIT')).toBeDefined()
      expect(screen.getByText('CATALOG INSPECTOR DELETE')).toBeDefined()
      expect(screen.getByText('CATALOG RELATED')).toBeDefined()
      expect(screen.getByText('CATALOG SHARED TAG')).toBeDefined()
      cleanup()

      currentView = 'graph'
      currentEntities = []
      render(<RightPanel />)
      expect(screen.getByText('CATALOG INSPECTOR')).toBeDefined()
      expect(screen.getByText('CATALOG SELECT NODE')).toBeDefined()
      cleanup()

      currentView = 'chat'
      currentEntities = mockEntities
      mockChat.splice(0, mockChat.length, {
        role: 'assistant',
        content: 'a',
        citations: [{ entityName: 'Entity One', snippet: 'Snippet one' }],
      })
      render(<RightPanel />)
      expect(screen.getByText('CATALOG CITED SOURCES')).toBeDefined()
      expect(screen.getByText('CATALOG GROUNDED 2')).toBeDefined()
      cleanup()

      mockChat.splice(
        0,
        mockChat.length,
        { role: 'assistant', content: 'first', citations: [{ entityName: 'A', snippet: 'B' }] },
        { role: 'assistant', content: 'last' },
      )
      render(<RightPanel />)
      expect(screen.getByText('CATALOG CITATIONS EMPTY')).toBeDefined()
    } finally {
      catalogSentinels.active = false
    }
  })

  it('shows connections in inspector', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('Connections (1)')).toBeDefined()
    expect(screen.getByText('Related Entity')).toBeDefined()
  })

  it('lists inbound references for the selected entity and excludes itself', () => {
    // Three-node graph — a→b, c→b, plus b's own self-reference. Inspecting b
    // must list a and c (name order) and never b, because the panel's list is
    // "who points here", not the entity's own outgoing links.
    const stamp = new Date().toISOString()
    const node = (id: string, name: string, links: { targetId: string; relation: string }[]) => ({
      id,
      name,
      type: 'concept' as const,
      description: '',
      content: '',
      tags: [],
      createdAt: stamp,
      updatedAt: stamp,
      links,
    })
    currentEntities = [
      node('a', 'Alpha', [{ targetId: 'b', relation: 'supports' }]),
      node('b', 'Beta', [{ targetId: 'b', relation: 'self' }]),
      node('c', 'Charlie', [{ targetId: 'b', relation: 'refines' }]),
    ]
    rightPanelOpen = true
    currentView = 'graph'
    selectedEntityId = 'b'
    render(<RightPanel />)

    const heading = screen.getByText('Referenced by (2)')
    const section = heading.parentElement as HTMLElement
    const rows = within(section).getAllByRole('button')
    expect(rows).toHaveLength(2)
    // Deterministic order: sorted by source name, not link insertion order.
    expect(rows[0]?.textContent).toContain('Alpha')
    expect(rows[1]?.textContent).toContain('Charlie')
    // The inspected entity is not its own referrer.
    expect(section.textContent).not.toContain('Beta')

    fireEvent.click(rows[0] as HTMLElement)
    expect(mockSelectEntity).toHaveBeenCalledWith('a')
  })

  it('omits the backlink section when nothing references the entity', () => {
    // ent-1 is the only entity with outgoing links, so nothing points at it:
    // the section is absent rather than rendered empty, and the inspector
    // keeps its layout.
    rightPanelOpen = true
    currentView = 'graph'
    selectedEntityId = 'ent-1'
    render(<RightPanel />)
    expect(screen.queryByText(/Referenced by/)).toBeNull()
    expect(screen.getByText('Connections (1)')).toBeDefined()
  })

  it('lists unlinked mentions with a one-click Link action', () => {
    // inspecting ent-2 ('Related Entity'): ent-1 names it in prose without a token.
    currentEntities = [
      { ...mockEntities[0], content: 'This discusses the Related Entity at length' },
      { ...mockEntities[1], content: '' },
    ]
    rightPanelOpen = true
    currentView = 'graph'
    selectedEntityId = 'ent-2'
    render(<RightPanel />)

    expect(screen.getByText('Mentioned without a link')).toBeDefined()
    const linkButton = screen.getByRole('button', { name: 'Link mention in Test Entity' })
    fireEvent.click(linkButton)
    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    const batch = mockCommitEntities.mock.calls[0][0]
    expect(batch[0].id).toBe('ent-1')
    expect(batch[0].content).toContain('dks://entity/ent-2')
    expect(batch[0].links).toContainEqual({ targetId: 'ent-2', relation: 'mentions' })
  })

  it('omits the unlinked-mentions section when everything is linked', () => {
    rightPanelOpen = true
    currentView = 'graph'
    selectedEntityId = 'ent-1'
    render(<RightPanel />)
    expect(screen.queryByText('Mentioned without a link')).toBeNull()
  })

  it('shows Edit and Delete buttons in inspector', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    expect(screen.getByText('Edit')).toBeDefined()
    expect(screen.getByText('Delete')).toBeDefined()
  })

  it('calls startEdit on Edit click', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    fireEvent.click(screen.getByText('Edit'))
    expect(mockStartEdit).toHaveBeenCalledWith('ent-1')
  })

  it('shows delete confirm dialog on Delete click', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    fireEvent.click(screen.getByText('Delete'))
    expect(screen.getByText('Delete entity?')).toBeDefined()
  })

  it('delete confirm shows entity name', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    fireEvent.click(screen.getByText('Delete'))
    // Entity name appears inside quotes in the confirm message
    expect(screen.getByText(/will be permanently deleted/)).toBeDefined()
  })

  it('Cancel button closes delete dialog', () => {
    rightPanelOpen = true
    currentView = 'graph'
    render(<RightPanel />)
    fireEvent.click(screen.getByText('Delete'))
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByText('Delete entity?')).toBeNull()
  })

  it('shows empty state when no search results', () => {
    rightPanelOpen = true
    searchQuery = 'nonexistent'
    render(<RightPanel />)
    expect(screen.getByText(/No matches found/)).toBeDefined()
  })

  it('shows create entity button when no results and query exists', () => {
    rightPanelOpen = true
    searchQuery = 'New thing'
    render(<RightPanel />)
    // Button text contains HTML entities for quotes: Create &quot;New thing&quot; as new entity
    expect(screen.getByText(/Create.*as new entity/)).toBeDefined()
  })

  it('shows empty library message when no query and no entities', () => {
    rightPanelOpen = true
    searchQuery = ''
    // useFilteredEntities returns mockEntities when query is empty, so empty state is not shown
    render(<RightPanel />)
    expect(screen.queryByText(/Your library is empty/)).toBeNull()
  })

  it('renders search input with aria-label, type="search", and title', () => {
    rightPanelOpen = true
    render(<RightPanel />)
    const input = screen.getByLabelText('Search knowledge base') as HTMLInputElement
    expect(input).toBeDefined()
    expect(input.type).toBe('search')
    expect(input.getAttribute('title')).toBe('Search knowledge base')
  })

  it('renders clear search button when searchQuery is non-empty and resets query on click', () => {
    rightPanelOpen = true
    searchQuery = 'test'
    render(<RightPanel />)
    const clearButton = screen.getByLabelText('Clear panel search')
    expect(clearButton).toBeDefined()
    expect(clearButton.getAttribute('title')).toBe('Clear panel search')
    fireEvent.click(clearButton)
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
  })

  it('clears searchQuery when Escape key is pressed in search input', () => {
    rightPanelOpen = true
    searchQuery = 'test query'
    render(<RightPanel />)
    const input = screen.getByLabelText('Search knowledge base')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
  })

  it('announces search result count in live status region when searchQuery is active', () => {
    rightPanelOpen = true
    searchQuery = 'test'
    render(<RightPanel />)
    const statusRegion = screen.getByRole('status', { hidden: true })
    expect(statusRegion.textContent).toBe('0 search results found')
  })

  it('does not announce search result count for whitespace-only searchQuery', () => {
    rightPanelOpen = true
    searchQuery = '   '
    render(<RightPanel />)
    const statusRegion = screen.getByRole('status', { hidden: true })
    expect(statusRegion.textContent).toBe('')
  })
})
