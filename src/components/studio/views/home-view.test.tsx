import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
const homeCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/home', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/home')>()
  const overrides: Record<string, string> = {
    'home.actions.today': 'CATALOG TODAY',
    'home.actions.newEntity': 'CATALOG NEW ENTITY',
    'home.actions.askLibrary': 'CATALOG ASK LIBRARY',
    'home.recent.title': 'CATALOG RECENT WORK',
    'home.recent.viewAll': 'CATALOG VIEW ALL',
    'home.typeBreakdown.title': 'CATALOG BY TYPE',
    'home.tip.title': 'CATALOG TIP',
    'home.tip.body': 'CATALOG TIP BODY',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (homeCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined) ?? actual.translate(key as never, ...args),
  }
})

import { HomeView } from './home-view'

vi.mock('framer-motion', () => {
  const div = ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
    <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
  )
  const section = ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
    <section {...(props as React.HTMLAttributes<HTMLElement>)}>{children}</section>
  )
  return { motion: { div, section } }
})

// Mock lucide-react icons
vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    FileText: Icon,
    Lightbulb: Icon,
    User: Icon,
    FolderKanban: Icon,
    ArrowUpRight: Icon,
    TrendingUp: Icon,
    CheckCircle2: Icon,
    Quote: Icon,
    Clock: Icon,
    Sparkles: Icon,
    LayoutDashboard: Icon,
    CalendarDays: Icon,
    ShieldAlert: Icon,
    Merge: Icon,
    ChevronDown: Icon,
    ChevronUp: Icon,
    Plus: Icon,
    X: Icon,
  }
})

// Mock reduced motion hook
vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}))

// Store mock setup
const mockSetView = vi.fn()
const mockStartNew = vi.fn()
const mockStartEdit = vi.fn()
const mockOpenClaimsList = vi.fn()

const mockEntities = [
  {
    id: 'ent-1',
    name: 'First Entity',
    type: 'concept',
    description: 'A test concept',
    content: '# First',
    updatedAt: new Date().toISOString(),
    links: [],
    tags: [],
    sourceUrl: '',
  },
  {
    id: 'ent-2',
    name: 'Second Entity',
    type: 'note',
    description: 'A test note',
    content: '# Second',
    updatedAt: new Date(Date.now() - 3600_000).toISOString(),
    links: [{ targetId: 'ent-1', relation: 'relates' }],
    tags: [],
    sourceUrl: '',
  },
]

const mockStats = {
  total: 2,
  claims: 1,
  verified: 0,
  connections: 1,
  byType: { note: 1, concept: 1, person: 0, project: 0 },
}

let currentEntities = mockEntities
let currentStats = mockStats

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      setView: mockSetView,
      startNew: mockStartNew,
      startEdit: mockStartEdit,
      openDailyNote: vi.fn(),
      recordClaimReview: vi.fn(),
      mergeEntities: vi.fn(),
      claims: [],
      entities: currentEntities,
      openClaimsList: mockOpenClaimsList,
    }),
  useStats: () => currentStats,
}))

describe('HomeView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentEntities = mockEntities
    currentStats = mockStats
  })

  it('renders today date in greeting row', () => {
    render(<HomeView />)
    const dateText = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    }).format(new Date())
    expect(screen.getByText(dateText)).toBeDefined()
  })

  it('renders compact stats row with entity count', () => {
    render(<HomeView />)
    expect(screen.getByText('Entities')).toBeDefined()
  })

  it('renders recent entities list', () => {
    render(<HomeView />)
    expect(screen.getByText('First Entity')).toBeDefined()
    expect(screen.getByText('Second Entity')).toBeDefined()
  })

  it('renders Recent work heading', () => {
    render(<HomeView />)
    expect(screen.getByText('Recent work')).toBeDefined()
  })

  it('calls startNew when New entity button is clicked', () => {
    render(<HomeView />)
    const btn = screen.getByRole('button', { name: /new entity/i })
    fireEvent.click(btn)
    expect(mockStartNew).toHaveBeenCalledOnce()
  })

  it('calls startEdit when a recent entity row is clicked', () => {
    render(<HomeView />)
    const row = screen.getByText('First Entity').closest('button')
    expect(row).toBeDefined()
    if (row) fireEvent.click(row)
    expect(mockStartEdit).toHaveBeenCalledWith('ent-1')
  })

  it('opens the claims list when the Claims stat card is clicked (#1343)', () => {
    render(<HomeView />)
    fireEvent.click(screen.getByText('Claims').closest('button')!)
    expect(mockOpenClaimsList).toHaveBeenCalledOnce()
    expect(mockOpenClaimsList).toHaveBeenCalledWith()
    expect(mockSetView).not.toHaveBeenCalled()
  })

  it('opens the claims list pre-filtered to verified from the Verified card', () => {
    render(<HomeView />)
    fireEvent.click(screen.getByText('Verified').closest('button')!)
    expect(mockOpenClaimsList).toHaveBeenCalledWith({ status: 'verified' })
  })

  it('renders empty state when no entities', () => {
    currentEntities = []
    currentStats = { total: 0, claims: 0, verified: 0, connections: 0, byType: { note: 0, concept: 0, person: 0, project: 0 } }
    render(<HomeView />)
    expect(screen.getByText(/No entities yet/)).toBeDefined()
  })

  it('takes its action, section and tip copy from the catalog (plan 264 #21)', () => {
    homeCopySentinels.active = true
    try {
      render(<HomeView />)
      expect(screen.getByText('CATALOG TODAY')).toBeDefined()
      expect(screen.getByText('CATALOG NEW ENTITY')).toBeDefined()
      expect(screen.getByText('CATALOG ASK LIBRARY')).toBeDefined()
      expect(screen.getByText('CATALOG RECENT WORK')).toBeDefined()
      expect(screen.getByText('CATALOG VIEW ALL')).toBeDefined()
      expect(screen.getByText('CATALOG BY TYPE')).toBeDefined()
      expect(screen.getByText('CATALOG TIP')).toBeDefined()
      expect(screen.getByText(/CATALOG TIP BODY/)).toBeDefined()
    } finally {
      homeCopySentinels.active = false
    }
  })

  it('renders type breakdown section when entities exist', () => {
    render(<HomeView />)
    expect(screen.getByText('By type')).toBeDefined()
  })

  it('renders tip section', () => {
    render(<HomeView />)
    expect(screen.getByText('Tip')).toBeDefined()
  })
})
