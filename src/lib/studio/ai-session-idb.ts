/**
 * Shared IndexedDB plumbing for the durable AI-session database (#1446, #1459).
 *
 * One database holds AI Harness working data, never a second corpus:
 *
 * - `sessions`: a session descriptor plus its (possibly encrypted) turn body.
 * - `drafts`: the per-session composer draft.
 * - `research-receipts`: bounded records of what one web-research turn
 *   attempted, keyed by receipt id and linked to a session by `sessionId`.
 *
 * The receipt store arrived in schema version 2. The upgrade handler only
 * creates stores that are missing, so an existing version-1 database keeps its
 * sessions and drafts untouched (additive and recoverable; nothing is dropped
 * or rewritten).
 *
 * Opening is single-flight with transient-failure recovery (#1454): a rejected
 * attempt is cleared immediately so the next call starts fresh.
 */

import { logger } from '@/lib/logging/logger'

/** Subsystem tag for AI-session storage logs. */
const log = logger.child({ area: 'store' })

/** IndexedDB database holding AI session and research-receipt records. */
export const AI_SESSIONS_DB_NAME = 'dks-ai-sessions'
/** Schema version. Bump when the record shape or store set changes. */
export const AI_SESSIONS_DB_VERSION = 2
/** Object store holding session records (descriptor + body). */
export const AI_SESSIONS_STORE = 'sessions'
/** Object store holding per-session draft inputs. */
export const AI_DRAFTS_STORE = 'drafts'
/** Object store holding research receipts (#1459). */
export const RESEARCH_RECEIPTS_STORE = 'research-receipts'

/** One in-flight open attempt. */
interface DbAttempt {
  readonly promise: Promise<IDBDatabase>
}

let currentAttempt: DbAttempt | null = null

/** Creates any store this schema version expects but the database lacks. */
const ensureStores = (db: IDBDatabase): void => {
  if (!db.objectStoreNames.contains(AI_SESSIONS_STORE)) {
    db.createObjectStore(AI_SESSIONS_STORE, { keyPath: 'descriptor.id' })
  }
  if (!db.objectStoreNames.contains(AI_DRAFTS_STORE)) {
    db.createObjectStore(AI_DRAFTS_STORE, { keyPath: 'sessionId' })
  }
  if (!db.objectStoreNames.contains(RESEARCH_RECEIPTS_STORE)) {
    db.createObjectStore(RESEARCH_RECEIPTS_STORE, { keyPath: 'id' })
  }
}

/** Opens the AI session database, recovering from transient failures. */
const openDatabase = (): Promise<IDBDatabase> => {
  if (currentAttempt !== null) return currentAttempt.promise

  const attempt: DbAttempt = {
    promise: new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(AI_SESSIONS_DB_NAME, AI_SESSIONS_DB_VERSION)

      request.onupgradeneeded = () => {
        ensureStores(request.result)
      }

      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          if (currentAttempt === attempt) currentAttempt = null
        }
        resolve(db)
      }

      request.onerror = () => {
        if (currentAttempt === attempt) currentAttempt = null
        reject(request.error ?? new Error('Failed to open AI sessions database'))
      }

      request.onblocked = () => {
        if (currentAttempt === attempt) currentAttempt = null
        reject(new Error('AI sessions database open blocked by another tab'))
      }
    }),
  }

  currentAttempt = attempt
  // Clear a rejected attempt so the next call retries fresh (#1454).
  attempt.promise.catch(() => {
    if (currentAttempt === attempt) currentAttempt = null
  })
  return attempt.promise
}

/**
 * Closes the cached connection so the database can be deleted or upgraded.
 *
 * Used by storage tests and by a simulated reload; production code keeps the
 * single-flight connection for the life of the tab.
 */
export const closeAiSessionsDatabase = async (): Promise<void> => {
  const attempt = currentAttempt
  currentAttempt = null
  if (attempt === null) return
  try {
    const db = await attempt.promise
    db.close()
  } catch (error) {
    log.debug('AI sessions database was not open to close', { error })
  }
}

/** Runs a callback inside a transaction on the named store. */
export const withAiSessionsStore = async <T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T>,
): Promise<T> => {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, mode)
    const store = transaction.objectStore(storeName)
    transaction.oncomplete = () => resolve(result)
    transaction.onerror = () =>
      reject(transaction.error ?? new Error(`Transaction failed on ${storeName}`))
    transaction.onabort = () =>
      reject(transaction.error ?? new Error(`Transaction aborted on ${storeName}`))
    let result: T
    fn(store)
      .then((value) => {
        result = value
      })
      .catch(reject)
  })
}

/** Wraps an IDBRequest in a promise. */
export const requestPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })

/** Reads a single raw record by key (no decoding — callers decode outside). */
export const readAiSessionsRecord = <T>(storeName: string, key: string): Promise<T | undefined> =>
  withAiSessionsStore(storeName, 'readonly', (store) =>
    requestPromise(store.get(key) as IDBRequest<T | undefined>),
  )
