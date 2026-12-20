/**
 * Test-only helpers for the hydration contract.
 *
 * `mergeHydratedState` and `HydrationRejectedError` used to live in the
 * production module although nothing in `src/` shipped them (plan 264 #26).
 * Keeping them here lets tests pin the rejection contract without exporting
 * dead API from `hydration.ts`, whose production surface is the nonthrowing
 * `hydrateWithOutcome` the store actually uses.
 */
import { hydrateWithOutcome, type HydratableState } from '@/lib/studio/hydration'

/**
 * Raised when a persisted payload must not enter the store.
 *
 * A throw aborts the persist middleware's hydration chain *before* its
 * post-migration `setItem`, so rejected envelopes stay on disk untouched.
 * That is exactly why the store never uses it: a throw in `merge` lands in
 * zustand's terminal catch, which skips setting `hasHydrated`.
 */
export class HydrationRejectedError extends Error {
  constructor(reason: string) {
    super(`Persisted state rejected: ${reason}`)
    this.name = 'HydrationRejectedError'
  }
}

/** Throwing wrapper around `hydrateWithOutcome`, for tests that expect an exception. */
export const mergeHydratedState = <S extends HydratableState>(persisted: unknown, current: S): S => {
  const outcome = hydrateWithOutcome(persisted, current)
  if (!outcome.ok) {
    throw new HydrationRejectedError(outcome.reason)
  }
  return outcome.state
}
