/**
 * Low-level IndexedDB primitives for canonical studio persistence (#1036).
 *
 * Kept separate from the migration/fallback policy so the storage adapter
 * stays under the repository's module-size limit and transaction handling has
 * one reviewable home.
 */
import type { StorageValue } from 'zustand/middleware'
import {
  canWriteAtRestDuringMigration,
  isAtRestEncryptionEnabled,
  withAtRestWriteLock,
} from './at-rest-session'
import { isAtRestEnvelope } from './at-rest-crypto'
import { AtRestWriteBlockedError } from './canonical-storage-at-rest'
import { logger } from '@/lib/logging/logger'
/** IndexedDB database holding the canonical corpus envelope. */
export const CANONICAL_DB_NAME = 'dks-canonical'
/** Schema version: 2 adds the per-entity revision store (#1060). */
export const CANONICAL_DB_VERSION = 2
/** Object store holding exactly one canonical envelope record. */
export const CANONICAL_OBJECT_STORE = 'state'
/** Key of the canonical envelope record. */
export const CANONICAL_RECORD_KEY = 'studio-corpus'
/**
 * Object store holding per-entity revisions. Kept OUT of the canonical envelope
 * so a corpus write never has to serialize history (#1060, ADR 053).
 */
export const REVISIONS_OBJECT_STORE = 'revisions'
/** Index from an entity id to its revisions. */
export const REVISION_ENTITY_INDEX = 'by-entity'
/** Index from a capture timestamp to revisions, oldest first. */
export const REVISION_CREATED_INDEX = 'by-created'

const log = logger.child({ area: 'store' })

/**
 * A single open attempt with generation tracking (#1454).
 *
 * The previous code cached one module-level `dbPromise` and never cleared it
 * on `onerror`/`onblocked`, so a transient open failure poisoned every
 * subsequent call until a full page reload. Each attempt now carries a
 * generation number; only the current generation may resolve, reject, or
 * clear the cached slot. A late callback from a superseded attempt closes its
 * database handle without touching the current attempt.
 *
 * Lifecycle:
 * - **Pending**: concurrent callers share the same promise (single-flight).
 * - **Resolved**: the healthy connection is cached and reused until
 *   `onversionchange` fires.
 * - **Rejected**: the attempt is cleared immediately so the next call starts
 *   a fresh open — a transient failure never poisons future attempts.
 */
interface DbAttempt {
  readonly generation: number
  readonly promise: Promise<IDBDatabase>
  /** True once resolved; false while pending or after rejection. */
  resolved: boolean
}

let currentAttempt: DbAttempt | null = null
let generationCounter = 0

/**
 * Clears the cached attempt only when `attempt` is still the current one.
 * A late callback from a superseded attempt must not evict a newer healthy
 * attempt (#1454).
 */
const clearAttemptIfCurrent = (attempt: DbAttempt): void => {
  if (currentAttempt === attempt) {
    currentAttempt = null
  }
}

/** Open (and cache) the canonical database. */
export const openCanonicalDatabase = (): Promise<IDBDatabase> => {
  // Reuse the cached attempt when one exists — whether still pending
  // (single-flight) or already resolved (healthy connection). A rejected
  // attempt clears itself in settleReject, so it never reaches this check.
  if (currentAttempt !== null) {
    return currentAttempt.promise
  }

  const generation = ++generationCounter
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>()
  const attempt: DbAttempt = { generation, promise, resolved: false }

  const settleReject = (error: Error): void => {
    // Clear the cached slot BEFORE rejecting so the next call to
    // openCanonicalDatabase() starts a fresh attempt (#1454). The
    // clearAttemptIfCurrent guard ensures a late rejection from a superseded
    // attempt cannot evict a newer healthy one.
    clearAttemptIfCurrent(attempt)
    reject(error)
  }

  if (typeof indexedDB === 'undefined') {
    settleReject(new Error('IndexedDB is not available'))
    return promise
  }

  const request = indexedDB.open(CANONICAL_DB_NAME, CANONICAL_DB_VERSION)
  request.onupgradeneeded = () => {
    const db = request.result
    if (!db.objectStoreNames.contains(CANONICAL_OBJECT_STORE)) {
      db.createObjectStore(CANONICAL_OBJECT_STORE)
    }
    if (!db.objectStoreNames.contains(REVISIONS_OBJECT_STORE)) {
      const revisions = db.createObjectStore(REVISIONS_OBJECT_STORE, { keyPath: 'id' })
      revisions.createIndex(REVISION_ENTITY_INDEX, 'entityId', { unique: false })
      revisions.createIndex(REVISION_CREATED_INDEX, 'createdAt', { unique: false })
    }
  }
  request.onsuccess = () => {
    const db = request.result
    // A late success from a superseded attempt must not resolve the current
    // attempt's promise or leak an unclosed handle (#1454). The superseded
    // promise is rejected (not left pending) so any code awaiting it — e.g.
    // closeCanonicalDatabase() during test cleanup — unblocks instead of
    // hanging forever.
    if (currentAttempt !== attempt) {
      db.close()
      reject(new Error('IndexedDB open was superseded by a newer attempt'))
      return
    }
    attempt.resolved = true
    db.onversionchange = () => {
      db.close()
      clearAttemptIfCurrent(attempt)
    }
    resolve(db)
  }
  request.onerror = () =>
    settleReject(request.error ?? new Error('IndexedDB open failed'))
  request.onblocked = () =>
    settleReject(new Error('IndexedDB open was blocked by another tab'))
  currentAttempt = attempt
  return promise
}

/** Read the canonical envelope, or null when no record exists. */
export const readIndexedEnvelope = async (): Promise<StorageValue<unknown> | null> => {
  const value = await readIndexedRawRecord()
  if (value === null) return null
  if (typeof value !== 'object' || !('state' in value)) {
    throw new Error('canonical record is not a { state, version } object')
  }
  return value as StorageValue<unknown>
}

/**
 * Read the stored canonical record verbatim, whatever its shape.
 *
 * The at-rest layer needs the raw record because an encrypted workspace stores
 * an envelope, not a `{ state, version }` value, and deciding which it is must
 * happen before validation rather than instead of it.
 */
export const readIndexedRawRecord = async (): Promise<unknown> => {
  const db = await openCanonicalDatabase()
  const { promise, resolve, reject } = Promise.withResolvers<unknown>()
  const transaction = db.transaction(CANONICAL_OBJECT_STORE, 'readonly')
  const request = transaction.objectStore(CANONICAL_OBJECT_STORE).get(CANONICAL_RECORD_KEY)
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
  const value = await promise
  return value === undefined ? null : value
}

/** Write the canonical record verbatim (plaintext value or at-rest envelope). */
export const writeIndexedRawRecord = async (
  value: unknown,
  allowAtRestStateMismatch = false,
): Promise<void> =>
  withAtRestWriteLock(async () => {
    const db = await openCanonicalDatabase()
    if (!canWriteAtRestDuringMigration()) {
      throw new AtRestWriteBlockedError('a workspace encryption migration is in progress')
    }
    const isEncrypted = isAtRestEnvelope(value)
    const encryptionActive = isAtRestEncryptionEnabled()
    if (!allowAtRestStateMismatch && encryptionActive !== isEncrypted) {
      throw new AtRestWriteBlockedError(
        'the canonical record does not match the workspace encryption state',
      )
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    let transaction: IDBTransaction
    try {
      transaction = db.transaction(CANONICAL_OBJECT_STORE, 'readwrite')
    } catch (error) {
      reject(error)
      return promise
    }
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'))
    try {
      transaction.objectStore(CANONICAL_OBJECT_STORE).put(value, CANONICAL_RECORD_KEY)
    } catch (error) {
      reject(error)
    }
    return promise
  })

/** Write the canonical envelope in one atomic transaction. */
export const writeIndexedEnvelope = async (value: StorageValue<unknown>): Promise<void> => {
  await writeIndexedRawRecord(value)
}

/** Every revision record verbatim, for the at-rest migration. */
export const readAllRevisionRecords = async (): Promise<unknown[]> => {
  const db = await openCanonicalDatabase()
  const { promise, resolve, reject } = Promise.withResolvers<unknown[]>()
  const transaction = db.transaction(REVISIONS_OBJECT_STORE, 'readonly')
  const request = transaction.objectStore(REVISIONS_OBJECT_STORE).getAll()
  request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : [])
  request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
  return promise
}

/**
 * Writes revision records verbatim in one transaction.
 *
 * Atomic on purpose: the at-rest migration replaces plaintext history with
 * ciphertext, so a partial write would leave a corpus whose history is half
 * readable and half not.
 */
export const writeRevisionRecords = async (records: readonly unknown[]): Promise<void> => {
  if (records.length === 0) return
  return withAtRestWriteLock(async () => {
    const db = await openCanonicalDatabase()
    if (!canWriteAtRestDuringMigration()) {
      throw new Error('a workspace encryption migration is in progress')
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const transaction = db.transaction(REVISIONS_OBJECT_STORE, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'))
    const store = transaction.objectStore(REVISIONS_OBJECT_STORE)
    for (const record of records) store.put(record)
    return promise
  })
}

/** Remove the canonical envelope. */
export const deleteIndexedEnvelope = async (): Promise<void> =>
  withAtRestWriteLock(async () => {
    const db = await openCanonicalDatabase()
    if (!canWriteAtRestDuringMigration()) {
      throw new Error('a workspace encryption migration is in progress')
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const transaction = db.transaction(CANONICAL_OBJECT_STORE, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.objectStore(CANONICAL_OBJECT_STORE).delete(CANONICAL_RECORD_KEY)
    return promise
  })

/** Close the cached database handle (tests/reset). */
export const closeCanonicalDatabase = async (): Promise<void> => {
  const attempt = currentAttempt
  currentAttempt = null
  if (attempt === null) return
  try {
    ;(await attempt.promise).close()
  } catch (error) {
    log.warn('Failed to close the canonical test database', { error })
  }
}

/** Delete the canonical database (tests only). */
export const deleteCanonicalDatabase = async (): Promise<void> => {
  await closeCanonicalDatabase()
  if (typeof indexedDB === 'undefined') return
  const { promise, resolve } = Promise.withResolvers<void>()
  const request = indexedDB.deleteDatabase(CANONICAL_DB_NAME)
  request.onsuccess = () => resolve()
  request.onerror = () => resolve()
  request.onblocked = () => resolve()
  await promise
}
