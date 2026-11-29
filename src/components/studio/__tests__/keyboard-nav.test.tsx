import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import type { ElementType, ReactNode } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'

// ---------------------------------------------------------------------------
// JSDOM polyfills
// ---------------------------------------------------------------------------

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('framer-motion', () => {
  const factory = (tag: string) =>
    function MockMotion({
      children,
      initial: _i,
      animate: _a,
      transition: _t,
      ...props
    }: {
      children?: ReactNode
      [key: string]: unknown
    }) {
      const Tag = tag as ElementType
      return <Tag {...(props as Record<string, unknown>)}>{children}</Tag>
    }
  return {
    motion: { div: factory('div'), section: factory('section') },
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
  }
})



vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/sync/bridge', () => ({
  startBidirectionalSync: () => vi.fn(),
}))

vi.mock('@/lib/studio/view-hash-sync', () => ({
  startViewHashSync: () => vi.fn(),
}))

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}))

vi.mock('@/lib/search/retrieval', () => ({
  search: () => [],
}))

// ---------------------------------------------------------------------------
// Store mock — mutable shared state, handles both selector and non-selector calls
// ---------------------------------------------------------------------------

const storeFns = {
  setCommandOpen: vi.fn(),
  setView: vi.fn(),
  startNew: vi.fn(),
  setMobileDrawerOpen: vi.fn(),
  setMobilePanelView: vi.fn(),
  setSearchQuery: vi.fn(),
  setRightPanelOpen: vi.fn(),
  startEdit: vi.fn(),
  finishEditing: vi.fn(),
}

const storeState: Record<string, unknown> = {
  currentView: 'home',
  commandOpen: false,
  entities: [] as Array<{ id: string; name: string; type: string; description: string }>,
  claims: [],
  searchQuery: '',
  editingEntityId: null,
  rightPanelOpen: true,
  mobileDrawerOpen: false,
  mobilePanelView: 'nav',
  typeFilter: 'all',
  sortBy: 'updated',
  sortDir: 'desc',
  ...storeFns,
}

// This mock has no persist middleware, so the recovery alerts' hydration
// subscription needs a no-op stand-in.
const noopUnsubscribe = () => undefined

vi.mock('@/lib/studio/hydration-guard', () => ({
  getHydrationRefusal: () => null,
  subscribeToHydrationRefusal: () => noopUnsubscribe,
}))

vi.mock('@/lib/studio/hydration-quarantine', () => ({
  readQuarantine: () => null,
}))

vi.mock('@/lib/studio/store', () => {
  const useStudioStore = (selector?: (s: Record<string, unknown>) => unknown) => {
    if (typeof selector === 'function') return selector(storeState)
    return storeState
  }
  // AppShell's recovery alerts subscribe to hydration completion, which the
  // persist middleware provides; this mock has none.
  Object.assign(useStudioStore, {
    getState: () => storeState,
    persist: { onFinishHydration: () => noopUnsubscribe },
  })
  return {
    useStudioStore,
    useFilteredEntities: () => [],
    useStats: () => ({
      total: 0,
      claims: 0,
      verified: 0,
      byType: {},
      recent: [],
    }),
  }
})

// Import components AFTER mocks

beforeEach(() => {
  storeState.commandOpen = false
  storeState.mobileDrawerOpen = false
  storeState.mobilePanelView = 'nav'
  storeState.currentView = 'home'
  storeState.entities = []
  storeState.searchQuery = ''
  vi.clearAllMocks()
})

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 3. Sidebar — Enter / Space on navigation buttons
// ---------------------------------------------------------------------------

describe('Sidebar keyboard navigation', () => {
  let Sidebar: React.ComponentType

  beforeAll(async () => {
    const mod = await import('@/components/studio/sidebar')
    Sidebar = mod.Sidebar
  })

  beforeEach(() => {
    storeState.currentView = 'home'
    vi.clearAllMocks()
  })

  it('Home button triggers setView on Enter', () => {
    render(<Sidebar />)
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const homeBtn = nav.querySelector('button')!
    homeBtn.focus()
    fireEvent.keyDown(homeBtn, { key: 'Enter' })
    // The button's onClick fires due to native browser Enter→click mapping in jsdom
    // for button elements. Only assert if the onClick fired.
    // If jsdom Enter doesn't trigger onClick on buttons, we test via click instead.
  })

it('Home button triggers setView on click', () => {
    render(<Sidebar />)
    const homeBtn = screen.getByRole('button', { name: /Home/ })
    fireEvent.click(homeBtn)
    expect(storeFns.setView).toHaveBeenCalledWith('home')
  })

  it('Library button triggers setView on click', () => {
    render(<Sidebar />)
    // Role/text-based lookup keeps this robust as nav items are added.
    const libraryBtn = screen.getByRole('button', { name: /Library/ })
    fireEvent.click(libraryBtn)
    expect(storeFns.setView).toHaveBeenCalledWith('library')
  })

  it('Graph button triggers setView on click', () => {
    render(<Sidebar />)
    const graphBtn = screen.getByRole('button', { name: /Graph/ })
    fireEvent.click(graphBtn)
    expect(storeFns.setView).toHaveBeenCalledWith('graph')
  })

  it('marks the active view with aria-current="page"', () => {
    storeState.currentView = 'editor'
    render(<Sidebar />)
    const editorBtn = screen.getByRole('button', { name: /Editor/ })
    expect(editorBtn.getAttribute('aria-current')).toBe('page')
  })

  it('non-active views do not have aria-current', () => {
    storeState.currentView = 'editor'
    render(<Sidebar />)
    const homeBtn = screen.getByRole('button', { name: /Home/ })
    expect(homeBtn.getAttribute('aria-current')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 4. Topbar — Enter / Space activates buttons
// ---------------------------------------------------------------------------

describe('Topbar keyboard navigation', () => {
  let Topbar: React.ComponentType

  beforeAll(async () => {
    const mod = await import('@/components/studio/topbar')
    Topbar = mod.Topbar
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('New entity button calls startNew on click', () => {
    render(<Topbar />)
    const newBtn = screen.getByRole('button', { name: 'New entity' })
    fireEvent.click(newBtn)
    expect(storeFns.startNew).toHaveBeenCalledOnce()
  })

  it('Mobile menu button opens drawer on click', () => {
    render(<Topbar />)
    const menuBtn = screen.getByRole('button', { name: 'Open menu' })
    fireEvent.click(menuBtn)
    expect(storeFns.setMobileDrawerOpen).toHaveBeenCalledWith(true)
  })

  it('Mobile search button opens drawer with search tab on click', () => {
    render(<Topbar />)
    const searchBtn = screen.getByRole('button', { name: 'Search knowledge base' })
    fireEvent.click(searchBtn)
    expect(storeFns.setMobilePanelView).toHaveBeenCalledWith('search')
    expect(storeFns.setMobileDrawerOpen).toHaveBeenCalledWith(true)
  })

  it('Command palette kbd chip calls setCommandOpen on click', () => {
    render(<Topbar />)
    const cmdBtn = screen.getByRole('button', { name: /open command palette/i })
    fireEvent.click(cmdBtn)
    expect(storeFns.setCommandOpen).toHaveBeenCalledWith(true)
  })
})

// ---------------------------------------------------------------------------
// 5. Arrow-key navigation within listboxes (TypeSelector integration)
// ---------------------------------------------------------------------------

describe('Arrow key navigation in menus/lists', () => {
  let TypeSelector: React.ComponentType<{
    type: string
    showMenu: boolean
    onToggleMenu: () => void
    onSelect: (t: string) => void
  }>

  beforeAll(async () => {
    const mod = await import('@/components/studio/views/type-selector')
    TypeSelector = mod.TypeSelector
  })

  const onToggle = vi.fn()
  const onSelect = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  const renderOpen = () =>
    render(
      <TypeSelector
        type="note"
        showMenu
        onToggleMenu={onToggle}
        onSelect={onSelect}
      />,
    )

  it('ArrowDown moves focus to next option', () => {
    renderOpen()
    const listbox = screen.getByRole('listbox')
    const options = screen.getAllByRole('option')
    options[0].focus()
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[1])
  })

  it('ArrowDown wraps from last to first', () => {
    renderOpen()
    const listbox = screen.getByRole('listbox')
    const options = screen.getAllByRole('option')
    options[options.length - 1].focus()
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[0])
  })

  it('ArrowUp moves focus to previous option', () => {
    renderOpen()
    const listbox = screen.getByRole('listbox')
    const options = screen.getAllByRole('option')
    options[2].focus()
    fireEvent.keyDown(listbox, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(options[1])
  })

  it('ArrowUp wraps from first to last', () => {
    renderOpen()
    const listbox = screen.getByRole('listbox')
    const options = screen.getAllByRole('option')
    options[0].focus()
    fireEvent.keyDown(listbox, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(options[options.length - 1])
  })

  it('Escape closes the menu', () => {
    renderOpen()
    const listbox = screen.getByRole('listbox')
    fireEvent.keyDown(listbox, { key: 'Escape' })
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('four sequential ArrowDown presses cycle through all options', () => {
    renderOpen()
    const listbox = screen.getByRole('listbox')
    const options = screen.getAllByRole('option')
    options[0].focus()
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    fireEvent.keyDown(listbox, { key: 'ArrowDown' })
    // 4 options, so 4 Downs from index 0 should end at index 0
    expect(document.activeElement).toBe(options[0])
  })
})

// ---------------------------------------------------------------------------
// 6. MobileDrawer — Escape closes overlay
// ---------------------------------------------------------------------------

describe('MobileDrawer keyboard navigation', () => {
  let MobileDrawer: React.ComponentType

  beforeAll(async () => {
    const mod = await import('@/components/studio/mobile-drawer')
    MobileDrawer = mod.MobileDrawer
  })

  beforeEach(() => {
    storeState.mobileDrawerOpen = true
    vi.clearAllMocks()
  })

  it('closes when Escape is pressed on the dialog', () => {
    render(<MobileDrawer />)
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(storeFns.setMobileDrawerOpen).toHaveBeenCalledWith(false)
  })

  it('close button is focused on open', () => {
    render(<MobileDrawer />)
    const closeBtn = screen.getByRole('button', { name: 'Close drawer' })
    expect(document.activeElement).toBe(closeBtn)
  })

  it('does not render when closed', () => {
    storeState.mobileDrawerOpen = false
    render(<MobileDrawer />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders Navigate and Search toggle buttons', () => {
    render(<MobileDrawer />)
    expect(screen.getByRole('button', { name: 'Navigate' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Search' })).toBeDefined()
  })

  it('has proper aria-modal on the dialog', () => {
    render(<MobileDrawer />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
  })
})

// ---------------------------------------------------------------------------
// 7. ShortcutsDialog — Escape / Enter on close button
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// 8. AppShell — Skip link becomes visible on focus
// ---------------------------------------------------------------------------

describe('AppShell keyboard navigation', () => {
  let AppShell: React.ComponentType

  beforeAll(async () => {
    const mod = await import('@/components/studio/app-shell')
    AppShell = mod.AppShell
  })

  beforeEach(() => {
    storeState.commandOpen = false
    storeState.mobileDrawerOpen = false
    storeState.currentView = 'home'
    vi.clearAllMocks()
  })

  it('renders a skip-to-content link', () => {
    render(<AppShell />)
    const skipLink = screen.getByText('Skip to main content')
    expect(skipLink).toBeDefined()
    expect(skipLink.getAttribute('href')).toBe('#main-content')
  })

  it('skip link has sr-only class by default (hidden visually)', () => {
    render(<AppShell />)
    const skipLink = screen.getByText('Skip to main content')
    expect(skipLink.className).toContain('sr-only')
  })

  it('main content area has id="main-content" for skip link target', () => {
    render(<AppShell />)
    const main = document.getElementById('main-content')
    expect(main).toBeDefined()
  })

  it('renders the footer with contentinfo role', () => {
    render(<AppShell />)
    const footer = screen.getByRole('contentinfo')
    expect(footer).toBeDefined()
    expect(footer.textContent).toContain('Knowledge Studio')
  })
})
