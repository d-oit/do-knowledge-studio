import { describe, it, expect, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'

vi.mock('@/lib/i18n/locale', () => ({ DISPLAY_LOCALE: 'de-DE' }))

vi.mock('framer-motion', () => {
  const div = ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
    <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
  )
  const section = ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
    <section {...(props as React.HTMLAttributes<HTMLElement>)}>{children}</section>
  )
  return { motion: { div, section } }
})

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

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}))

const mockEntities = [
  {
    id: 'ent-1',
    name: 'First Entity',
    type: 'concept',
    description: 'A test concept',
    content: '',
    updatedAt: new Date().toISOString(),
    links: [],
    tags: [],
    sourceUrl: '',
  },
]

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      setView: vi.fn(),
      startNew: vi.fn(),
      startEdit: vi.fn(),
      openDailyNote: vi.fn(),
      recordClaimReview: vi.fn(),
      mergeEntities: vi.fn(),
      claims: [],
      entities: mockEntities,
      openClaimsList: vi.fn(),
    }),
  useStats: () => ({
    total: 1,
    claims: 0,
    verified: 0,
    connections: 0,
    byType: { concept: 1 },
  }),
}))

import { HomeView } from './home-view'

describe('HomeView date locale', () => {
  it('formats the greeting date in the runtime display locale (plan 264 #21)', () => {
    render(<HomeView />)
    const dateText = new Intl.DateTimeFormat('de-DE', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    }).format(new Date())
    expect(screen.getByText(dateText)).toBeDefined()
  })
})
