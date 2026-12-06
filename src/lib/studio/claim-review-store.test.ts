import { describe, it, expect } from 'vitest'
import { useStudioStore } from './store'
import { installStoreCoverageHooks } from './store-coverage-support'

installStoreCoverageHooks()

const DAY_MS = 24 * 60 * 60 * 1000

const seedClaim = () => {
  useStudioStore.getState().saveEntity({
    id: 'e-review',
    name: 'Review subject',
    type: 'note',
    description: '',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  })
  useStudioStore.getState().addClaim({
    entityId: 'e-review',
    statement: 'Claims are reviewed deliberately',
    confidence: 0.6,
    verification: 'unverified',
  })
  return useStudioStore.getState().claims[0]!
}

describe('recordClaimReview', () => {
  it('verifies a claim and schedules the next review', () => {
    const claim = seedClaim()
    useStudioStore.getState().recordClaimReview(claim.id, 'verified')

    const updated = useStudioStore.getState().claims.find((c) => c.id === claim.id)!
    expect(updated.verification).toBe('verified')
    expect(updated.consecutiveVerifications).toBe(1)
    expect(updated.lastReviewedAt).toBeDefined()
    expect(Date.parse(updated.lastReviewedAt!)).toBeGreaterThan(Date.now() - DAY_MS)
  })

  it('disputing resets the review interval', () => {
    const claim = seedClaim()
    useStudioStore.getState().recordClaimReview(claim.id, 'verified')
    useStudioStore.getState().recordClaimReview(claim.id, 'disputed')

    const updated = useStudioStore.getState().claims.find((c) => c.id === claim.id)!
    expect(updated.verification).toBe('disputed')
    expect(updated.consecutiveVerifications).toBe(0)
  })

  it('ignores an unknown claim id', () => {
    seedClaim()
    const before = useStudioStore.getState().claims
    useStudioStore.getState().recordClaimReview('missing', 'verified')
    expect(useStudioStore.getState().claims).toEqual(before)
  })
})
