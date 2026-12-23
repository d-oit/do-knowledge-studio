/**
 * Studio error boundary copy.
 *
 * Used by `src/components/studio/error-boundary.tsx` and
 * `view-error-boundary.tsx`. Kept apart from `framework-errors.ts`, which
 * owns the route-level `src/app/*` fallbacks.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Heading of the default `ErrorBoundary` fallback. */
  'errorBoundary.title': 'Something went wrong',
  /** Body copy when a thrown error carries no message. */
  'errorBoundary.unexpected': 'An unexpected error occurred.',
  /** Button that resets the `ErrorBoundary`. */
  'errorBoundary.retry': 'Try again',
  /** Heading of the per-view fallback, naming the failed view. */
  'errorBoundary.viewFailed': (viewName: string) => `${viewName} failed to load`,
  /** Body copy for a non-`AppError` thrown inside a view. */
  'errorBoundary.viewUnexpected': 'An unexpected error occurred. Please try reloading this view.',
  /** Button that resets the `ViewErrorBoundary`. */
  'errorBoundary.reload': 'Reload view',
}

/** Typed `translate` helper bound to the studio error boundary message scope. */
export const translate = makeT(messages)
