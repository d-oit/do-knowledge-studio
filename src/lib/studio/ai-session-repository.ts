/**
 * IndexedDB repository for durable AI Harness sessions (#1446, Plan 287 PR 1).
 *
 * One typed repository — not a `sessionId`-prefixed store explosion, not a
 * second corpus in localStorage. Sessions are working transcripts, kept
 * strictly separate from the canonical knowledge corpus.
 *
 * Follows `canonical-storage-idb.ts` patterns: single-flight database open
 * with transient failure recovery (a rejected attempt is cleared immediately
 * so the next call starts fresh), `onversionchange` handling, and explicit
 * transaction lifecycle.
 *
 * Privacy: this repository never receives provider secrets or decrypted key
 * material. `ChatReplyMeta` (the only provider-derived data stored) carries
 * attribution only — never prompt content or raw provider bodies.
 */

import { logger } from '@/lib/logging/logger'
import {
  AI_SESSION_SCHEMA_VERSION,
  type AiSession,
  type AiSessionDescriptor,
  type AiSessionDraft,
  type AiTurn,
} from './ai-session-types'

/** Subsystem tag for AI-session repository logs. */
const log = logger.child({ area: 'store' })

/** IndexedDB database holding AI session records. */
export const AI_SESSIONS_DB_NAME = 'dks-ai-sessions'
/** Schema version. Bump when the record shape changes. */
export const AI_SESSIONS_DB_VERSION = 1
/** Object store holding session records (descriptor + turns). */
export const AI_SESSIONS_STORE = 'sessions'
/** Object store holding per-session draft inputs. */
export const AI_DRAFTS_STORE = 'drafts'

// ---------------------------------------------------------------------------
// Database open — single-flight with transient failure recovery (#1454 pattern)
// ---------------------------------------------------------------------------

interface DbAttempt {
  readonly promise: Promise<IDBDatabase>
}

let currentAttempt: DbAttempt | null = null

/** Opens the AI sessions database, recovering from transient failures. */
const openDatabase = (): Promise<IDBDatabase> => {
  if (currentAttempt !== null) return currentAttempt.promise

  const attempt: DbAttempt = {
    promise: new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(AI_SESSIONS_DB_NAME, AI_SESSIONS_DB_VERSION)

      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(AI_SESSIONS_STORE)) {
          db.createObjectStore(AI_SESSIONS_STORE, { keyPath: 'descriptor.id' })
        }
        if (!db.objectStoreNames.contains(AI_DRAFTS_STORE)) {
          db.createObjectStore(AI_DRAFTS_STORE, { keyPath: 'sessionId' })
        }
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

// ---------------------------------------------------------------------------
// Transaction helper
// ---------------------------------------------------------------------------

/** Runs a callback inside a transaction on the named store. */
const withStore = async <T>(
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
const requestPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'))
  })

// ---------------------------------------------------------------------------
// Session CRUD
// ---------------------------------------------------------------------------

/** Creates a new session with an optional title. Returns the descriptor. */
export const createSession = async (title?: string): Promise<AiSessionDescriptor> => {
  const now = new Date().toISOString()
  const descriptor: AiSessionDescriptor = {
    id: crypto.randomUUID(),
    title: title ?? `Session ${now.slice(0, 10)}`,
    createdAt: now,
    updatedAt: now,
    turnCount: 0,
    schemaVersion: AI_SESSION_SCHEMA_VERSION,
  }
  const session: AiSession = { descriptor, turns: [] }
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.put(session))
  })
  log.info('AI session created', { sessionId: descriptor.id })
  return descriptor
}

/** Lists all session descriptors, most recently updated first. */
export const listSessions = async (): Promise<AiSessionDescriptor[]> => {
  return withStore(AI_SESSIONS_STORE, 'readonly', async (store) => {
    const sessions = await requestPromise(store.getAll() as IDBRequest<AiSession[]>)
    return sessions
      .map((s) => s.descriptor)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  })
}

/** Loads a full session (descriptor + turns) by ID. Returns null if absent. */
export const getSession = async (sessionId: string): Promise<AiSession | null> => {
  return withStore(AI_SESSIONS_STORE, 'readonly', async (store) => {
    const session = await requestPromise(store.get(sessionId) as IDBRequest<AiSession | undefined>)
    return session ?? null
  })
}

/** Renames a session. Returns the updated descriptor, or null if absent. */
export const renameSession = async (
  sessionId: string,
  title: string,
): Promise<AiSessionDescriptor | null> => {
  return withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    const session = await requestPromise(store.get(sessionId) as IDBRequest<AiSession | undefined>)
    if (!session) return null
    session.descriptor.title = title
    session.descriptor.updatedAt = new Date().toISOString()
    await requestPromise(store.put(session))
    return session.descriptor
  })
}

/** Deletes a session and its draft. Idempotent — absent IDs are a no-op. */
export const deleteSession = async (sessionId: string): Promise<void> => {
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
  await withStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
  log.info('AI session deleted', { sessionId })
}

/** Appends a turn to a session, updating turnCount and updatedAt. */
export const addTurn = async (sessionId: string, turn: AiTurn): Promise<void> => {
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    const session = await requestPromise(store.get(sessionId) as IDBRequest<AiSession | undefined>)
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`)
    }
    session.turns.push(turn)
    session.descriptor.turnCount = session.turns.length
    session.descriptor.updatedAt = new Date().toISOString()
    await requestPromise(store.put(session))
  })
}

/** Replaces all turns in a session (used when loading a saved transcript). */
export const setTurns = async (sessionId: string, turns: AiTurn[]): Promise<void> => {
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    const session = await requestPromise(store.get(sessionId) as IDBRequest<AiSession | undefined>)
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`)
    }
    session.turns = turns
    session.descriptor.turnCount = turns.length
    session.descriptor.updatedAt = new Date().toISOString()
    await requestPromise(store.put(session))
  })
}

// ---------------------------------------------------------------------------
// Draft persistence
// ---------------------------------------------------------------------------

/** Saves or updates a session draft. Returns the stored draft. */
export const saveDraft = async (
  sessionId: string,
  content: string,
): Promise<AiSessionDraft> => {
  return withStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    const existing = await requestPromise(
      store.get(sessionId) as IDBRequest<AiSessionDraft | undefined>,
    )
    const draft: AiSessionDraft = {
      sessionId,
      content,
      updatedAt: new Date().toISOString(),
      revision: (existing?.revision ?? 0) + 1,
    }
    await requestPromise(store.put(draft))
    return draft
  })
}

/** Loads a session draft. Returns null if no draft exists. */
export const getDraft = async (sessionId: string): Promise<AiSessionDraft | null> => {
  return withStore(AI_DRAFTS_STORE, 'readonly', async (store) => {
    const draft = await requestPromise(
      store.get(sessionId) as IDBRequest<AiSessionDraft | undefined>,
    )
    return draft ?? null
  })
}

/** Deletes a session draft. Idempotent. */
export const deleteDraft = async (sessionId: string): Promise<void> => {
  await withStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
}
