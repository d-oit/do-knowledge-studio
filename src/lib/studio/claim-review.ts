/**
 * Claim review queue (Plan 242 Wave 1).
 *
 * `daily-notes.ts` owns the interval arithmetic; this module turns stored
 * claims into review states and applies a review outcome, so the UI and the
 * store share one definition of "due". Nothing here mutates a claim.
 */
import {
  REVIEW_INTERVALS_DAYS,
  daysUntilReview,
  type ClaimReviewState,
} from './daily-notes'
import type { Claim } from './types'

/** A review decision the user can record. */
export type ClaimReviewOutcome = 'verified' | 'disputed'

/** A claim whose next review is due now. */
export interface DueClaim {
  claim: Claim
  /** Days until the next review; due claims report 0. */
  daysUntil: number
}

/** Highest interval index reachable by consecutive verifications. */
const MAX_INTERVAL_INDEX = REVIEW_INTERVALS_DAYS.length - 1

/** Fallback anchor for a claim stored before creation timestamps existed. */
const UNKNOWN_TIMESTAMP = '1970-01-01T00:00:00.000Z'

/**
 * Review state for one stored claim. Conflicts are supplied by the caller so
 * this module does not depend on whichever conflict detector is in use.
 */
export const reviewStateOf = (claim: Claim, hasConflict = false): ClaimReviewState => ({
  verification: claim.verification,
  confidence: claim.confidence,
  consecutiveVerifications: claim.consecutiveVerifications ?? 0,
  lastReviewedAt: claim.lastReviewedAt ?? null,
  updatedAt: claim.updatedAt ?? claim.createdAt ?? UNKNOWN_TIMESTAMP,
  hasConflict,
})

/** Ranks a due claim: disputes first, then the least confident. */
const dueRank = (claim: Claim): number => {
  if (claim.verification === 'disputed') return 0
  if (claim.verification === 'unverified') return 1
  return 2
}

/** Every claim due for review now, most urgent first. */
export const buildReviewQueue = (
  claims: readonly Claim[],
  now: number = Date.now(),
  conflictingIds: ReadonlySet<string> = new Set(),
): DueClaim[] =>
  claims
    .map((claim) => ({
      claim,
      daysUntil: daysUntilReview(reviewStateOf(claim, conflictingIds.has(claim.id)), now),
    }))
    .filter((entry) => entry.daysUntil <= 0)
    .sort(
      (a, b) =>
        dueRank(a.claim) - dueRank(b.claim) ||
        a.claim.confidence - b.claim.confidence ||
        a.claim.statement.localeCompare(b.claim.statement),
    )

/**
 * The claim fields a recorded review changes. Verifying advances the review
 * interval; disputing resets it, so a challenged claim comes back immediately.
 * Confidence is deliberately left alone — a review is a judgement about the
 * evidence, not a silent recalculation of how strong the claim is.
 */
export const applyReviewOutcome = (
  claim: Claim,
  outcome: ClaimReviewOutcome,
  reviewedAt: string,
): Partial<Claim> =>
  outcome === 'verified'
    ? {
        verification: 'verified',
        lastReviewedAt: reviewedAt,
        consecutiveVerifications: Math.min(
          (claim.consecutiveVerifications ?? 0) + 1,
          MAX_INTERVAL_INDEX,
        ),
      }
    : {
        verification: 'disputed',
        lastReviewedAt: reviewedAt,
        consecutiveVerifications: 0,
      }
