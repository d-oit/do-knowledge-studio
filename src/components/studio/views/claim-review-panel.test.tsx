import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Claim } from '@/lib/studio/types'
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
})
