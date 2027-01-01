/**
 * Shared exclusive section for auto-backup writes (#1506).
 *
 * Scheduled runs (`use-auto-backup.ts`) and manual runs (`auto-backup-panel.tsx`)
 * can overlap. Both must serialize from archive-name reservation through
 * promotion, rotation, and settings advancement so a same-second collision
 * never lets one invocation overwrite, verify, or delete another's archive.
 *
 * Web Locks coordinate same-origin tabs; an in-process FIFO queue serializes
 * callers when Web Locks are missing or the lock request fails.
 */
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for auto-backup lock logs. */
const log = logger.child({ area: 'backup' })

/** Origin-scoped Web Lock name serializing scheduled and manual backups. */
export const AUTO_BACKUP_LOCK_NAME = 'dks-auto-backup-write'

/** Minimal LockManager surface used here (injectable for tests). */
export type AutoBackupLockManager = Pick<LockManager, 'request'>

/** Injectable lock dependencies. */
export interface AutoBackupLockDeps {
  /** LockManager override; defaults to `navigator.locks`. */
  locks?: AutoBackupLockManager | undefined
}

/** Tail of the in-process FIFO queue used when Web Locks are unavailable. */
let inProcessTail: Promise<void> = Promise.resolve()

/** Runs one operation after every earlier in-process operation finishes. */
const runInProcess = async <T>(operation: () => Promise<T>): Promise<T> => {
  const previous = inProcessTail
  let release: () => void = () => undefined
  inProcessTail = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous
  try {
    return await operation()
  } finally {
    release()
  }
}

/** Runs one operation under the Web Lock when available. */
const runWithWebLock = async <T>(
  operation: () => Promise<T>,
  locks: AutoBackupLockManager | undefined,
): Promise<T> => {
  if (locks === undefined || typeof locks.request !== 'function') return operation()
  let entered = false
  try {
    return await locks.request(AUTO_BACKUP_LOCK_NAME, { mode: 'exclusive' }, async () => {
      entered = true
      return operation()
    })
  } catch (error) {
    if (entered) throw error
    log.warn('Auto-backup Web Lock request failed; serializing in-process only', { error })
    return operation()
  }
}

/**
 * Runs `operation` inside the shared auto-backup exclusive section. Same-tab
 * callers always queue in-process first (so even an inline test double cannot
 * run them concurrently), then take the Web Lock for cross-tab exclusion. A
 * thrown operation error propagates after the lock releases. A rejected Web
 * Locks request before the callback starts falls back to in-process only.
 */
export const withAutoBackupLock = async <T>(
  operation: () => Promise<T>,
  deps: AutoBackupLockDeps = {},
): Promise<T> => {
  const locks =
    deps.locks ?? (typeof navigator !== 'undefined' ? navigator.locks : undefined)
  return runInProcess(() => runWithWebLock(operation, locks))
}
