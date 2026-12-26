/**
 * Cross-tab writer lease for encrypted workspaces (#1453, PR 1).
 *
 * When at-rest encryption is enabled, cross-tab plaintext sync is disabled
 * (to preserve confidentiality), which means two unlocked tabs can silently
 * overwrite each other's whole-corpus envelopes — the last writer wins and
 * neither user sees a conflict. This module provides a Web Locks-based
 * writer lease: only the tab holding the lease may write; secondary tabs
 * must go read-only.
 *
 * The lease is held for the lifetime of the tab's writing session, not per
 * write — unlike the per-operation migration/write locks in
 * `at-rest-session.ts`. It is released on page teardown, workspace lock,
 * encryption disable, or explicit release.
 *
 * PR 1 scope: the lease module itself (pure logic + injected tests). UI
 * integration (read-only banner, write-path gating) lands in later PRs.
 *
 * Degraded mode: when Web Locks are unavailable, the lease is granted
 * unconditionally (single-tab assumption). Callers must surface this in the
 * UI — silently falling back to independent read/write envelopes is exactly
 * the data-loss scenario this module exists to prevent (#1453 stage 3).
 */

import { logger } from '@/lib/logging/logger'

/** Subsystem tag for writer-lease logs. */
const log = logger.child({ area: 'store' })

/** Origin-scoped lock name for the encrypted-workspace writer lease. */
export const WRITER_LOCK_NAME = 'dks-encrypted-writer'

/** Injectable dependencies for testing. */
export interface WriterLeaseDeps {
  /** LockManager override; defaults to `navigator.locks`. */
  locks?: LockManager | undefined
  /** Called when the lease is acquired. */
  onAcquired?: () => void
}

/** Handle returned by {@link acquireWriterLease}. */
export interface WriterLeaseHandle {
  /** True when this tab holds the lease and may write. */
  readonly held: boolean
  /** Releases the lease, allowing another tab to acquire it. */
  release(): void
}

interface LeaseState {
  held: boolean
  generation: number
  releaseHold: (() => void) | null
}

const NO_LEASE: LeaseState = { held: false, generation: 0, releaseHold: null }

let leaseState: LeaseState = { ...NO_LEASE }
let generationCounter = 0

/**
 * Attempts to acquire the writer lease. When another tab holds it, returns
 * `{ held: false }` immediately (the caller must go read-only). When Web
 * Locks are unavailable, grants the lease unconditionally in degraded mode.
 *
 * A generation counter invalidates stale concurrent acquisitions: if a
 * newer attempt starts while an older one is pending, the older callback
 * aborts instead of claiming the lease.
 */
export const acquireWriterLease = async (
  deps: WriterLeaseDeps = {},
): Promise<WriterLeaseHandle> => {
  if (leaseState.held) {
    return { held: true, release: releaseWriterLease }
  }

  const locks =
    deps.locks ?? (typeof navigator !== 'undefined' ? navigator.locks : undefined)

  // Degraded mode: no Web Locks API. Grant unconditionally but log loudly —
  // the UI must tell the user that cross-tab safety is not guaranteed.
  if (locks === undefined) {
    log.warn(
      'Web Locks unavailable: writer lease granted unconditionally. ' +
        'Cross-tab write safety is NOT guaranteed (#1453).',
    )
    leaseState = { held: true, generation: ++generationCounter, releaseHold: null }
    deps.onAcquired?.()
    return { held: true, release: releaseWriterLease }
  }

  const generation = ++generationCounter
  let releaseHold: (() => void) | null = null
  const holdPromise = new Promise<void>((resolve) => {
    releaseHold = resolve
  })

  // The locks.request() outer promise resolves only when the callback
  // completes — which for a held lease is at release time, not acquisition
  // time. A side-channel promise signals the acquisition result immediately.
  let signalAcquired: ((held: boolean) => void) | null = null
  const acquiredPromise = new Promise<boolean>((resolve) => {
    signalAcquired = resolve
  })

  // PR Lens review: catch request rejections (e.g. SecurityError) so a
  // failed request resolves { held: false } instead of hanging forever.
  void locks
    .request(
      WRITER_LOCK_NAME,
      { mode: 'exclusive', ifAvailable: true },
      async (lock) => {
        // Another tab holds the lease, or this attempt was superseded.
        if (lock === null || generation !== generationCounter) {
          signalAcquired?.(false)
          return
        }
        leaseState = { held: true, generation, releaseHold }
        signalAcquired?.(true)
        // PR Lens review: if onAcquired throws, the callback exits and Web
        // Locks frees the lock — clear leaseState so holdsWriterLease()
        // does not report a held lease that no longer exists.
        try {
          deps.onAcquired?.()
        } catch (error) {
          log.error('Writer lease onAcquired callback failed', { error })
          if (leaseState.generation === generation) {
            leaseState = { ...NO_LEASE }
          }
          releaseHold?.()
          return
        }
        // Hold the lock until releaseWriterLease() resolves holdPromise.
        // Involuntary-loss detection (lock stolen) is not possible with the
        // Web Locks API — the callback simply continues without the lock.
        // Loss detection for the UI lands with the session integration PR.
        await holdPromise
      },
    )
    .catch((error: unknown) => {
      log.warn('Writer lease lock request failed', { error })
      signalAcquired?.(false)
    })

  const held = await acquiredPromise
  return held
    ? { held: true, release: releaseWriterLease }
    : { held: false, release: () => {} }
}

/** True when this tab currently holds the writer lease. */
export const holdsWriterLease = (): boolean => leaseState.held

/**
 * Releases the writer lease. Safe to call when no lease is held. Invalidates
 * any pending acquisition by advancing the generation counter.
 */
export const releaseWriterLease = (): void => {
  const { releaseHold } = leaseState
  leaseState = { ...NO_LEASE }
  generationCounter += 1
  releaseHold?.()
}

/** Resets all module state. For tests only. */
export const resetWriterLeaseForTests = (): void => {
  releaseWriterLease()
  generationCounter = 0
}
