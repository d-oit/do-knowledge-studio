import { describe, it, expect } from 'vitest'
import { REVIEW_INTERVALS_DAYS } from './daily-notes'
import { applyReviewOutcome, buildReviewQueue, reviewStateOf } from './claim-review'
import type { Claim } from './types'

const DAY_MS = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-06T12:00:00.000Z')

const claim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c-1',
  entityId: 'e-1',
  statement: 'A claim',
  confidence: 0.8,
  verification: 'verified',
  updatedAt: new Date(NOW).toISOString(),
  ...overrides,
})

describe('claim review queue', () => {
  it('includes unverified and disputed claims immediately', () => {
    const queue = buildReviewQueue(
      [
        claim({ id: 'c-unverified', verification: 'unverified' }),
        claim({ id: 'c-disputed', verification: 'disputed' }),
      ],
      NOW,
    )
    expect(queue.map((entry) => entry.claim.id)).toEqual(['c-disputed', 'c-unverified'])
  })

  it('excludes a recently verified claim and includes a stale one', () => {
    const fresh = claim({
      id: 'c-fresh',
      lastReviewedAt: new Date(NOW - DAY_MS).toISOString(),
      consecutiveVerifications: 2,
    })
    const stale = claim({
      id: 'c-stale',
      lastReviewedAt: new Date(NOW - 40 * DAY_MS).toISOString(),
      consecutiveVerifications: 2,
    })
    const queue = buildReviewQueue([fresh, stale], NOW)
    expect(queue.map((entry) => entry.claim.id)).toEqual(['c-stale'])
  })

  it('treats a caller-supplied conflict as due even when just verified', () => {
    const conflicted = claim({
      id: 'c-conflict',
      lastReviewedAt: new Date(NOW).toISOString(),
      consecutiveVerifications: 3,
    })
    expect(buildReviewQueue([conflicted], NOW)).toHaveLength(0)
    expect(buildReviewQueue([conflicted], NOW, new Set(['c-conflict']))).toHaveLength(1)
  })

  it('reads missing review fields as never reviewed', () => {
    const state = reviewStateOf(claim({ verification: 'unverified' }))
    expect(state.consecutiveVerifications).toBe(0)
    expect(state.lastReviewedAt).toBeNull()
  })
})

describe('applyReviewOutcome', () => {
  it('advances the interval and stamps the review time', () => {
    const reviewedAt = new Date(NOW).toISOString()
    const next = applyReviewOutcome(claim({ consecutiveVerifications: 1 }), 'verified', reviewedAt)
    expect(next).toEqual({
      verification: 'verified',
      lastReviewedAt: reviewedAt,
      consecutiveVerifications: 2,
    })
  })

  it('caps consecutive verifications at the longest interval', () => {
    const next = applyReviewOutcome(
      claim({ consecutiveVerifications: REVIEW_INTERVALS_DAYS.length * 2 }),
      'verified',
      new Date(NOW).toISOString(),
    )
    expect(next.consecutiveVerifications).toBe(REVIEW_INTERVALS_DAYS.length - 1)
  })

  it('resets the interval when a claim is disputed', () => {
    const next = applyReviewOutcome(claim({ consecutiveVerifications: 4 }), 'disputed', 'now')
    expect(next.verification).toBe('disputed')
    expect(next.consecutiveVerifications).toBe(0)
  })

  it('never rewrites confidence', () => {
    const next = applyReviewOutcome(claim({ confidence: 0.42 }), 'verified', 'now')
    expect(next).not.toHaveProperty('confidence')
  })
})
