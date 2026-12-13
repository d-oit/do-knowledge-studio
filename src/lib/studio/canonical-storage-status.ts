/**
 * Canonical-storage status surface (extracted from canonical-storage.ts).
 *
 * The adapter's write/read routines need to report where the session's writes
 * are going, and UI needs to subscribe to that without importing the whole
 * adapter. Keeping the mutable status here also keeps `canonical-storage.ts`
 * within the file-size budget while it gains the per-write result API.
 */
import { logger } from '@/lib/logging/logger'

/** Where the current session's canonical writes are going. */
export type CanonicalStorageMode =
  | 'indexeddb'
  | 'legacy-fallback'
  | 'unavailable'
  | 'write-failed'
  | 'locked'

/** Snapshot of the adapter's last known mode and failure reason. */
export interface CanonicalStorageStatus {
  mode: CanonicalStorageMode
  reason: string | null
}

let mode: CanonicalStorageMode = 'unavailable'
let failureReason: string | null = null
/** Subsystem tag for canonical-storage status logs. */
const log = logger.child({ area: 'store' })
const statusListeners = new Set<() => void>()

/** The most recent read/migration outcome, for diagnostics and tests. */
export const getCanonicalStorageStatus = (): CanonicalStorageStatus => ({
  mode,
  reason: failureReason,
})

/** Subscribes to canonical-storage mode changes; returns an unsubscribe. */
export const subscribeToCanonicalStorageStatus = (listener: () => void): (() => void) => {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}

/** Publishes a new mode and reason to every subscriber. */
export const setStatus = (nextMode: CanonicalStorageMode, reason: string | null = null): void => {
  mode = nextMode
  failureReason = reason
  for (const listener of statusListeners) {
    try {
      listener()
    } catch (error) {
      log.error('Canonical storage status listener failed', { error })
    }
  }
}
