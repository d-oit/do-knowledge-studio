import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Entity } from '@/lib/studio/types'

const libraryCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/library')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'library.health.title': 'CATALOG LIBRARY HEALTH',
    'library.health.toFix': (count: string) => `CATALOG ${count} TO FIX`,
    'library.health.toReview': (count: string) => `CATALOG ${count} TO REVIEW`,
    'library.health.mergeFirst': 'CATALOG MERGE INTO THE FIRST',
    'library.health.moreFindings': (count: string) => `CATALOG ${count} MORE FINDINGS`,
    'library.health.mergeTitle': 'CATALOG MERGE TITLE',
    'library.health.mergeBody': (loser: string, survivor: string) =>
      `CATALOG MERGE ${loser} INTO ${survivor}`,
    'library.health.mergeConfirm': 'CATALOG MERGE CONFIRM',
    'library.footer.showAll': (total: string) => `CATALOG SHOW ALL ${total}`,
    'library.footer.showFewer': 'CATALOG SHOW FEWER',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = libraryCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { ChevronDown: Icon, ChevronUp: Icon, Merge: Icon, ShieldAlert: Icon }
})

const mockStartEdit = vi.fn()
const mockMergeEntities = vi.fn()
const storeState = vi.hoisted(() => ({ entities: [] as Entity[], claims: [] as unknown[] }))

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: storeState.entities,
      claims: storeState.claims,
      startEdit: mockStartEdit,
      mergeEntities: mockMergeEntities,
    }),
}))

import { LibraryHealthPanel } from './library-health-panel'

const entity = (id: string, name: string, links: Entity['links'] = []): Entity => ({
  id,
  name,
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links,
})

const seedIssues = () => {
  storeState.entities = [
    entity('e1', 'Alpha', [{ targetId: 'missing-1', relation: 'relates' }]),
    entity('e2', 'Dup'),
    entity('e3', 'Dup'),
    entity('e4', 'Other'),
    entity('e5', 'Other'),
    entity('e6', 'Beta', [{ targetId: 'missing-2', relation: 'relates' }]),
  ]
  storeState.claims = []
}

describe('LibraryHealthPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedIssues()
  })

  it('reads every label from the library catalog (plan 264 #21)', () => {
    libraryCopySentinels.active = true
    try {
      render(<LibraryHealthPanel />)
      expect(screen.getByText('CATALOG LIBRARY HEALTH')).toBeDefined()
      expect(screen.getByText('CATALOG 2 TO FIX')).toBeDefined()
      expect(screen.getByText('CATALOG MERGE INTO THE FIRST')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG SHOW ALL 4' })).toBeDefined()
      expect(screen.getByText('CATALOG 1 MORE FINDINGS')).toBeDefined()

      fireEvent.click(screen.getByRole('button', { name: 'CATALOG SHOW ALL 4' }))
      expect(screen.getByRole('button', { name: 'CATALOG SHOW FEWER' })).toBeDefined()
    } finally {
      libraryCopySentinels.active = false
    }
  })

  it('opens the merge dialog from the catalog and confirms the merge', () => {
    libraryCopySentinels.active = true
    try {
      render(<LibraryHealthPanel />)
      fireEvent.click(screen.getByRole('button', { name: 'CATALOG MERGE INTO THE FIRST' }))
      expect(screen.getByText('CATALOG MERGE TITLE')).toBeDefined()
      expect(screen.getByText('CATALOG MERGE Dup INTO Dup')).toBeDefined()
      fireEvent.click(screen.getByRole('button', { name: 'CATALOG MERGE CONFIRM' }))
      expect(mockMergeEntities).toHaveBeenCalledWith('e2', 'e3')
    } finally {
      libraryCopySentinels.active = false
    }
  })
})
