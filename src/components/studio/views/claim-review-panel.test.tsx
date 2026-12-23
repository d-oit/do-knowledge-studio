import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Claim } from '@/lib/studio/types'

const claimsCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/claims', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/claims')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'claims.review.title': 'CATALOG REVIEW QUEUE',
    'claims.review.due': (n: string) => `CATALOG ${n} DUE`,
    'claims.review.verify': 'CATALOG VERIFY',
    'claims.review.dispute': 'CATALOG DISPUTE',
    'claims.review.showFewer': 'CATALOG SHOW FEWER',
    'claims.review.showAll': (n: string) => `CATALOG SHOW ALL ${n}`,
    'claims.review.unknownEntity': 'CATALOG UNKNOWN ENTITY',
    'claims.review.moreDue': (n: string) => `CATALOG ${n} MORE CLAIMS DUE`,
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = claimsCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

import { ClaimReviewPanel } from './claim-review-panel'

vi.mock('@/lib/studio/claim-review', () => ({
  buildReviewQueue: vi.fn(() => []),
}))

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    AlertTriangle: Icon,
    Check: Icon,
    CheckCircle2: Icon,
    ChevronDown: Icon,
    ChevronUp: Icon,
    Circle: Icon,
    ShieldCheck: Icon,
  }
})

const mockOpenClaimsList = vi.fn()
const mockRecordClaimReview = vi.fn()

const storeState = vi.hoisted(() => ({ claims: [] as Claim[], entities: [] as unknown[] }))

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      claims: storeState.claims,
      entities: storeState.entities,
      recordClaimReview: mockRecordClaimReview,
      openClaimsList: mockOpenClaimsList,
    }),
}))

const makeClaim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c1',
  entityId: 'e1',
  statement: 'A due claim',
  confidence: 0.8,
  verification: 'unverified',
  ...overrides,
})

import { buildReviewQueue } from '@/lib/studio/claim-review'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(buildReviewQueue).mockReturnValue([])
})

describe('ClaimReviewPanel', () => {
  it('renders nothing when no claims are due', () => {
    storeState.claims = [makeClaim()]
    render(<ClaimReviewPanel />)
    expect(screen.queryByText('Review queue')).toBeNull()
  })

  it('hands off the exact claim through the shared claims navigation (#1343)', () => {
    const due = makeClaim({ id: 'c-due', entityId: 'e1', statement: 'Due statement' })
    vi.mocked(buildReviewQueue).mockReturnValue([{ claim: due, daysUntil: 0 }])
    storeState.entities = [{ id: 'e1', name: 'Owning Note' }]
    render(<ClaimReviewPanel />)

    fireEvent.click(screen.getByRole('button', { name: 'Owning Note' }))
    expect(mockOpenClaimsList).toHaveBeenCalledOnce()
    expect(mockOpenClaimsList).toHaveBeenCalledWith({ claimId: 'c-due' })
    expect(mockRecordClaimReview).not.toHaveBeenCalled()
  })

  it('still records review outcomes inline', () => {
    const due = makeClaim({ id: 'c-due' })
    vi.mocked(buildReviewQueue).mockReturnValue([{ claim: due, daysUntil: 0 }])
    render(<ClaimReviewPanel />)

    fireEvent.click(screen.getByRole('button', { name: /Dispute/i }))
    expect(mockRecordClaimReview).toHaveBeenCalledWith('c-due', 'disputed')
    expect(mockOpenClaimsList).not.toHaveBeenCalled()
  })

  it('reads review queue copy from the claims catalog (plan 264 #21)', () => {
    const due = makeClaim({ id: 'c-due', entityId: 'missing', statement: 'Due statement' })
    const due2 = makeClaim({ id: 'c-2', entityId: 'missing', statement: 'Second' })
    const due3 = makeClaim({ id: 'c-3', entityId: 'missing', statement: 'Third' })
    const due4 = makeClaim({ id: 'c-4', entityId: 'missing', statement: 'Fourth' })
    vi.mocked(buildReviewQueue).mockReturnValue([
      { claim: due, daysUntil: 0 },
      { claim: due2, daysUntil: 0 },
      { claim: due3, daysUntil: 0 },
      { claim: due4, daysUntil: 0 },
    ])
    storeState.entities = []
    claimsCopySentinels.active = true
    try {
      const { rerender } = render(<ClaimReviewPanel />)
      expect(screen.getByText('CATALOG REVIEW QUEUE')).toBeDefined()
      expect(screen.getByText('CATALOG 4 DUE')).toBeDefined()
      expect(screen.getAllByText('CATALOG UNKNOWN ENTITY').length).toBeGreaterThan(0)
      expect(screen.getAllByRole('button', { name: /CATALOG VERIFY/ }).length).toBeGreaterThan(0)
      expect(screen.getAllByRole('button', { name: /CATALOG DISPUTE/ }).length).toBeGreaterThan(0)
      expect(screen.getByRole('button', { name: /CATALOG SHOW ALL 4/ })).toBeDefined()
      expect(screen.getByText('CATALOG 1 MORE CLAIMS DUE')).toBeDefined()
      fireEvent.click(screen.getByRole('button', { name: /CATALOG SHOW ALL 4/ }))
      rerender(<ClaimReviewPanel />)
      expect(screen.getByRole('button', { name: /CATALOG SHOW FEWER/ })).toBeDefined()
    } finally {
      claimsCopySentinels.active = false
    }
  })
})
