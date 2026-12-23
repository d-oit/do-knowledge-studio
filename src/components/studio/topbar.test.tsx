import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const navCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/nav', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/nav')>()
  const overrides: Record<string, string> = {
    'nav.topbar.openMenu': 'CATALOG OPEN MENU',
    'nav.topbar.mobileSearch': 'CATALOG SEARCH KNOWLEDGE BASE',
    'nav.topbar.clearFilter': 'CATALOG CLEAR FILTER',
    'nav.topbar.newEntity': 'CATALOG NEW ENTITY',
    'nav.topbar.newShort': 'CATALOG NEW SHORT',
    'nav.topbar.searchPlaceholder': 'CATALOG SEARCH PLACEHOLDER',
    'nav.topbar.filterPlaceholder': 'CATALOG FILTER PLACEHOLDER',
    'nav.topbar.searchLabel': 'CATALOG SEARCH LABEL',
    'nav.topbar.filterLabel': 'CATALOG FILTER LABEL',
    'nav.topbar.openPalette': 'CATALOG OPEN PALETTE',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (navCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined) ?? actual.translate(key as never, ...args),
  }
})

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { Menu: Icon, Plus: Icon, Search: Icon, X: Icon }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

const mockStartNew = vi.fn()
const mockSetCommandOpen = vi.fn()
const mockSetSearchQuery = vi.fn()
const mockSetMobileDrawerOpen = vi.fn()
const mockSetMobilePanelView = vi.fn()

let currentView = 'home'
let searchQuery = ''

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector?: (s: Record<string, unknown>) => unknown) => {
    const state = {
      currentView,
      startNew: mockStartNew,
      setCommandOpen: mockSetCommandOpen,
      searchQuery,
      setSearchQuery: mockSetSearchQuery,
      setMobileDrawerOpen: mockSetMobileDrawerOpen,
      setMobilePanelView: mockSetMobilePanelView,
    }
    return typeof selector === 'function' ? selector(state) : state
  },
}))

import { Topbar } from './topbar'

describe('Topbar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentView = 'home'
    searchQuery = ''
  })

  it('renders the view title', () => {
    render(<Topbar />)
    expect(screen.getByRole('heading', { name: 'Studio' })).toBeDefined()
  })

  it('renders the subtitle', () => {
    render(<Topbar />)
    expect(screen.getByText('Your knowledge base at a glance')).toBeDefined()
  })

  it('shows correct title for different views', () => {
    currentView = 'editor'
    const { unmount } = render(<Topbar />)
    expect(screen.getByRole('heading', { name: 'Editor' })).toBeDefined()
    unmount()

    currentView = 'library'
    render(<Topbar />)
    expect(screen.getByRole('heading', { name: 'Library' })).toBeDefined()
  })

  it('shows correct title for all view IDs', () => {
    const views = [
      { id: 'home', title: 'Studio' },
      { id: 'graph', title: 'Graph' },
      { id: 'mindmap', title: 'Mind Map' },
      { id: 'chat', title: 'Chat' },
      { id: 'ai', title: 'AI Harness' },
      { id: 'triz', title: 'TRIZ Matrix' },
      { id: 'export', title: 'Export' },
      { id: 'sync', title: 'Sync' },
    ]
    for (const view of views) {
      currentView = view.id
      const { unmount } = render(<Topbar />)
      expect(screen.getByRole('heading', { name: view.title })).toBeDefined()
      unmount()
    }
  })

  it('shows New entity button', () => {
    render(<Topbar />)
    expect(screen.getByLabelText('New entity')).toBeDefined()
  })

  it('calls startNew on New entity click', () => {
    render(<Topbar />)
    fireEvent.click(screen.getByLabelText('New entity'))
    expect(mockStartNew).toHaveBeenCalled()
  })

  it('shows search input with Search placeholder for non-library views', () => {
    currentView = 'home'
    render(<Topbar />)
    expect(screen.getByPlaceholderText('Search…')).toBeDefined()
  })

  it('shows Filter library placeholder for library view', () => {
    currentView = 'library'
    render(<Topbar />)
    expect(screen.getByPlaceholderText('Filter library…')).toBeDefined()
  })

  it('search input updates store on change', () => {
    render(<Topbar />)
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'test' } })
    expect(mockSetSearchQuery).toHaveBeenCalledWith('test')
  })


  it('renders command palette button', () => {
    render(<Topbar />)
    expect(screen.getByRole('button', { name: /open command palette/i })).toBeDefined()
  })


  it('renders mobile menu button', () => {
    render(<Topbar />)
    expect(screen.getByLabelText('Open menu')).toBeDefined()
  })

  it('opens mobile drawer on menu click', () => {
    render(<Topbar />)
    fireEvent.click(screen.getByLabelText('Open menu'))
    expect(mockSetMobileDrawerOpen).toHaveBeenCalledWith(true)
  })

  it('renders mobile search button', () => {
    render(<Topbar />)
    expect(screen.getByLabelText('Search knowledge base')).toBeDefined()
  })

  it('renders the platform-aware command palette label from the hydration-safe hook', () => {
    // jsdom's platform is not macOS, so the chip must show the Ctrl+ form.
    // NOTE: this test alone cannot detect a module-scope navigator.platform
    // regression (a direct read also yields Ctrl+K in jsdom) — that invariant
    // is pinned by the renderToString SSR case in
    // src/lib/studio/use-platform-shortcut.test.tsx.
    render(<Topbar />)
    // The computed name is the sr-only context plus the visible chip:
    // "Open command palette" stays in the name (WCAG 2.5.3) without a
    // mismatched aria-label.
    expect(
      screen.getByRole('button', { name: /open command palette/i }).textContent
    ).toContain('Ctrl+K')
  })

  it('opens mobile drawer on search tab on search click', () => {
    render(<Topbar />)
    fireEvent.click(screen.getByLabelText('Search knowledge base'))
    expect(mockSetMobilePanelView).toHaveBeenCalledWith('search')
    expect(mockSetMobileDrawerOpen).toHaveBeenCalledWith(true)
  })

  it('does not render a static offline badge (#874)', () => {
    // The pill was static marketing that contradicted the real OfflineIndicator
    // banner; the topbar must not show status-looking chrome with no state.
    render(<Topbar />)
    expect(screen.queryByText('Offline ready')).toBeNull()
  })

  it('uses correct aria-label for library filter', () => {
    currentView = 'library'
    render(<Topbar />)
    expect(screen.getByLabelText('Filter library')).toBeDefined()
  })

  it('uses correct aria-label for search', () => {
    currentView = 'home'
    render(<Topbar />)
    expect(screen.getByLabelText('Search')).toBeDefined()
  })

  it('renders input with type="search"', () => {
    render(<Topbar />)
    const input = screen.getByLabelText('Search') as HTMLInputElement
    expect(input.type).toBe('search')
  })

  it('renders clear search button when searchQuery is non-empty and handles click', () => {
    searchQuery = 'test query'
    render(<Topbar />)
    const clearButton = screen.getByLabelText('Clear quick filter')
    expect(clearButton).toBeDefined()
    expect(clearButton.getAttribute('title')).toBe('Clear quick filter')
    fireEvent.click(clearButton)
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
  })

  it('clears searchQuery on Escape key in search input when searchQuery is non-empty', () => {
    searchQuery = 'test query'
    render(<Topbar />)
    fireEvent.keyDown(screen.getByLabelText('Search'), { key: 'Escape' })
    expect(mockSetSearchQuery).toHaveBeenCalledWith('')
  })

  it('reads topbar control copy from the nav catalog (plan 264 #21)', () => {
    navCopySentinels.active = true
    try {
      const { rerender } = render(<Topbar />)
      expect(screen.getByLabelText('CATALOG OPEN MENU')).toBeDefined()
      expect(screen.getByLabelText('CATALOG SEARCH KNOWLEDGE BASE')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG SEARCH PLACEHOLDER')).toBeDefined()
      expect(screen.getByLabelText('CATALOG SEARCH LABEL')).toBeDefined()
      expect(screen.getByLabelText('CATALOG NEW ENTITY')).toBeDefined()
      expect(screen.getByText('CATALOG NEW SHORT')).toBeDefined()
      expect(screen.getByText('CATALOG NEW ENTITY')).toBeDefined()
      expect(screen.getByText('CATALOG OPEN PALETTE')).toBeDefined()

      currentView = 'library'
      searchQuery = 'filter'
      rerender(<Topbar />)
      expect(screen.getByPlaceholderText('CATALOG FILTER PLACEHOLDER')).toBeDefined()
      expect(screen.getByLabelText('CATALOG FILTER LABEL')).toBeDefined()
      expect(screen.getByLabelText('CATALOG CLEAR FILTER')).toHaveAttribute(
        'title',
        'CATALOG CLEAR FILTER',
      )
    } finally {
      navCopySentinels.active = false
    }
  })
})
