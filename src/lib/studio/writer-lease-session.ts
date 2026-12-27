/**
 * Binds the cross-tab writer lease to the at-rest session lifecycle
 * (#1453, PR 2).
 *
 * When the workspace is unlocked (encryption flag on + session key
 * installed), this tab attempts to acquire the writer lease. When the
 * workspace locks, encryption is disabled, or a migration starts, the lease
 * is released. The lease is also released on page teardown.
 *
 * After the async acquisition completes, the session status is revalidated
 * (epoch check): if the workspace locked or a newer sync started while the
 * acquisition was pending, the just-acquired lease is released immediately
 * rather than letting a stale tab write.
 *
 * PR 2 scope: lifecycle binding + status getter. Write-path gating (PR 3)
 * and the read-only UI banner (PR 4) consume {@link getWriterLeaseStatus}.
 */

import { logger } from '@/lib/logging/logger'
import {
  getAtRestSessionStatus,
  isAtRestEncryptionEnabled,
  subscribeToAtRestSession,
} from './at-rest-session'
import {
  acquireWriterLease,
  type WriterLeaseDeps,
  type WriterLeaseHandle,
} from './writer-lease'

/** Subsystem tag for writer-lease session logs. */
const log = logger.child({ area: 'store' })

/** Writer lease status for the write path and UI. */
export type WriterLeaseStatus =
  /** Encryption is off — no lease needed, this tab may write. */
  | 'not-required'
  /** Encryption on, session unlocked, lease acquisition in flight. */
  | 'acquiring'
  /** This tab holds the lease and may write. */
  | 'held'
  /** Another tab holds the lease — this tab must go read-only. */
  | 'denied'
  /** Web Locks unavailable — lease granted unconditionally (degraded). */
  | 'degraded'

/** Module-level status, updated by each binding's sync. */
let currentStatus: WriterLeaseStatus = 'not-required'

/** Listeners notified whenever the writer lease status changes. */
const statusListeners = new Set<() => void>()

/** Sets the status and notifies listeners if it changed. */
const setStatus = (status: WriterLeaseStatus): void => {
  if (currentStatus === status) return
  currentStatus = status
  for (const listener of statusListeners) {
    try {
      listener()
    } catch (error) {
      log.error('Writer lease status listener failed', { error })
    }
  }
}

/** Returns the current writer lease status for the write path and UI. */
export const getWriterLeaseStatus = (): WriterLeaseStatus => currentStatus

/**
 * Subscribes to writer lease status changes. Returns an unsubscribe function.
 * The listener fires only when the status actually changes.
 */
export const subscribeToWriterLeaseStatus = (listener: () => void): (() => void) => {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}

/** Overrides the status. For tests only. */
export const setWriterLeaseStatusForTests = (status: WriterLeaseStatus): void => {
  setStatus(status)
}

/** Returns the number of active status listeners. For tests only. */
export const getWriterLeaseListenerCountForTests = (): number => statusListeners.size

/**
 * Binds the writer lease to the at-rest session lifecycle. Returns an
 * unsubscribe function that releases the lease and detaches all listeners.
 *
 * Safe to call once at app initialization. Each call creates an independent
 * binding with closure-scoped state; the underlying lease module state is
 * shared (single lease per origin).
 */
export const bindWriterLeaseToSession = (
  deps: WriterLeaseDeps = {},
): (() => void) => {
  if (typeof window === 'undefined') return () => {}

  let currentHandle: WriterLeaseHandle | null = null
  let syncGeneration = 0
  let disposed = false

  const sync = async (): Promise<void> => {
    if (disposed) return
    const myGeneration = ++syncGeneration
    const status = getAtRestSessionStatus()

    // Session off, locked, or transitioning — release any held lease.
    if (status !== 'unlocked') {
      if (currentHandle !== null) {
        currentHandle.release()
        currentHandle = null
      }
      // No lease is held when the session is not unlocked. The write path
      // separately checks the session status for lock state.
      setStatus('not-required')
      return
    }

    // Already holding the lease — nothing to do.
    if (currentHandle?.held === true) {
      setStatus('held')
      return
    }

    // Revalidate before acquiring: encryption must still be enabled.
    if (!isAtRestEncryptionEnabled()) {
      setStatus('not-required')
      return
    }

    setStatus('acquiring')
    const handle = await acquireWriterLease(deps)
    if (disposed) {
      handle.release()
      return
    }

    // Epoch check: a newer sync started while this acquisition was pending.
    if (myGeneration !== syncGeneration) {
      handle.release()
      return
    }

    // Epoch check: the session changed during acquisition (locked, disabled,
    // or migrating) — release immediately rather than writing stale.
    if (getAtRestSessionStatus() !== 'unlocked') {
      handle.release()
      setStatus('not-required')
      return
    }

    currentHandle = handle
    if (handle.held) {
      // PR Lens review: detect degraded mode (Web Locks unavailable) so the
      // UI can warn that cross-tab safety is not guaranteed.
      const locksAvailable =
        deps.locks !== undefined ||
        (typeof navigator !== 'undefined' && navigator.locks !== undefined)
      setStatus(locksAvailable ? 'held' : 'degraded')
      if (!locksAvailable) {
        log.warn(
          'Writer lease granted in degraded mode: Web Locks unavailable. ' +
            'Cross-tab write safety is NOT guaranteed (#1453).',
        )
      }
    } else {
      // Another tab holds the lease — this tab must go read-only.
      setStatus('denied')
      log.warn(
        'Writer lease denied: another tab holds the encrypted-workspace ' +
          'writer lease. This tab is read-only until the lease is released (#1453).',
      )
    }
  }

  // Initial sync, then react to session changes.
  void sync()
  const unsubscribe = subscribeToAtRestSession(() => {
    void sync()
  })

  // Release on page teardown so a closing tab never holds the lease.
  // PR Lens review: also clear the status — the lease is no longer held.
  const onTeardown = (): void => {
    currentHandle?.release()
    currentHandle = null
    setStatus('not-required')
  }
  window.addEventListener('pagehide', onTeardown)

  return () => {
    disposed = true
    syncGeneration += 1
    unsubscribe()
    window.removeEventListener('pagehide', onTeardown)
    onTeardown()
    setStatus('not-required')
  }
}

/** Re-export for convenience — the write path checks this before persisting. */
export { holdsWriterLease } from './writer-lease'
