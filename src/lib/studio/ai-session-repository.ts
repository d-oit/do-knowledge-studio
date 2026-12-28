/**
 * IndexedDB repository for durable AI Harness sessions (#1446, Plan 287 PR 1/3).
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
 * At-rest encryption (PR 3, ADR 048): session turn bodies and draft content are
 * encrypted with the in-memory corpus key whenever one is held, via
 * `ai-session-at-rest.ts`. Descriptors stay plaintext so sessions can be listed.
 * When the workspace is encrypted but locked, body reads throw
 * `AiSessionLockedError` and writes throw `AiSessionWriteBlockedError` — the
 * repository fails closed rather than touching plaintext.
 *
 * TRANSACTION RULE: WebCrypto encode/decode runs OUTSIDE every transaction.
 * Awaiting `crypto.subtle` inside a transaction lets it go inactive before a
 * follow-up request (TransactionInactiveError in real browsers), so each
 * function does its crypto before or after the `withStore` call, never inside.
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
import {
  decodeDraftContent,
  decodeSessionBody,
  encodeDraftContent,
  encodeSessionBody,
  type StoredDraftContent,
  type StoredSessionBody,
} from './ai-session-at-rest'

/** Subsystem tag for AI-session repository logs. */
const log = logger.child({ area: 'store' })

/** IndexedDB database holding AI session records. */
export const AI_SESSIONS_DB_NAME = 'dks-ai-sessions'
/** Schema version. Bump when the record shape changes. */
export const AI_SESSIONS_DB_VERSION = 1
/** Object store holding session records (descriptor + body). */
export const AI_SESSIONS_STORE = 'sessions'
/** Object store holding per-session draft inputs. */
export const AI_DRAFTS_STORE = 'drafts'

/** Raw stored session record; `turns` may be an encrypted envelope (PR 3). */
interface StoredAiSession {
  descriptor: AiSessionDescriptor
  turns: StoredSessionBody
}

/** Raw stored draft record; `content` may be an encrypted envelope (PR 3). */
interface StoredAiDraft {
  sessionId: string
  content: StoredDraftContent
  updatedAt: string
  revision: number
}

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

/** Reads a single raw record by key (no decoding — callers decode outside). */
const readRecord = <T>(storeName: string, key: string): Promise<T | undefined> =>
  withStore(storeName, 'readonly', (store) =>
    requestPromise(store.get(key) as IDBRequest<T | undefined>),
  )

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
  // Encode OUTSIDE the transaction; throws AiSessionWriteBlockedError when locked.
  const body = await encodeSessionBody([])
  const record: StoredAiSession = { descriptor, turns: body }
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.put(record))
  })
  log.info('AI session created', { sessionId: descriptor.id })
  return descriptor
}

/** Lists all session descriptors, most recently updated first. */
export const listSessions = async (): Promise<AiSessionDescriptor[]> => {
  return withStore(AI_SESSIONS_STORE, 'readonly', async (store) => {
    const records = await requestPromise(store.getAll() as IDBRequest<StoredAiSession[]>)
    return records
      .map((r) => r.descriptor)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  })
}

/**
 * Loads a full session (descriptor + decrypted turns) by ID. Returns null if
 * absent. Throws `AiSessionLockedError` when the body is encrypted but the
 * workspace is locked.
 */
export const getSession = async (sessionId: string): Promise<AiSession | null> => {
  const record = await readRecord<StoredAiSession>(AI_SESSIONS_STORE, sessionId)
  if (!record) return null
  // Decode OUTSIDE the transaction.
  const turns = await decodeSessionBody(record.turns)
  return { descriptor: record.descriptor, turns }
}

/** Renames a session. Returns the updated descriptor, or null if absent. */
export const renameSession = async (
  sessionId: string,
  title: string,
): Promise<AiSessionDescriptor | null> => {
  return withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    const record = await requestPromise(
      store.get(sessionId) as IDBRequest<StoredAiSession | undefined>,
    )
    if (!record) return null
    // Only the plaintext descriptor changes; the (possibly encrypted) body is
    // written back untouched, so renaming works even while the workspace is locked.
    record.descriptor.title = title
    record.descriptor.updatedAt = new Date().toISOString()
    await requestPromise(store.put(record))
    return record.descriptor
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
  const record = await readRecord<StoredAiSession>(AI_SESSIONS_STORE, sessionId)
  if (!record) {
    throw new Error(`Session not found: ${sessionId}`)
  }
  // Decode + encode OUTSIDE any transaction (read-modify-write spans two).
  const turns = await decodeSessionBody(record.turns)
  turns.push(turn)
  const body = await encodeSessionBody(turns)
  const descriptor: AiSessionDescriptor = {
    ...record.descriptor,
    turnCount: turns.length,
    updatedAt: new Date().toISOString(),
  }
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.put({ descriptor, turns: body } satisfies StoredAiSession))
  })
}

/** Replaces all turns in a session (used when loading a saved transcript). */
export const setTurns = async (sessionId: string, turns: AiTurn[]): Promise<void> => {
  // Encode OUTSIDE the transaction; throws AiSessionWriteBlockedError when locked.
  const body = await encodeSessionBody(turns)
  await withStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    const record = await requestPromise(
      store.get(sessionId) as IDBRequest<StoredAiSession | undefined>,
    )
    if (!record) {
      throw new Error(`Session not found: ${sessionId}`)
    }
    const descriptor: AiSessionDescriptor = {
      ...record.descriptor,
      turnCount: turns.length,
      updatedAt: new Date().toISOString(),
    }
    await requestPromise(store.put({ descriptor, turns: body } satisfies StoredAiSession))
  })
}

// ---------------------------------------------------------------------------
// Draft persistence
// ---------------------------------------------------------------------------

/** Saves or updates a session draft. Returns the stored (decrypted) draft. */
export const saveDraft = async (
  sessionId: string,
  content: string,
): Promise<AiSessionDraft> => {
  // Encode OUTSIDE the transaction; throws AiSessionWriteBlockedError when locked.
  const stored = await encodeDraftContent(content)
  const now = new Date().toISOString()
  return withStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    const existing = await requestPromise(
      store.get(sessionId) as IDBRequest<StoredAiDraft | undefined>,
    )
    const record: StoredAiDraft = {
      sessionId,
      content: stored,
      updatedAt: now,
      revision: (existing?.revision ?? 0) + 1,
    }
    await requestPromise(store.put(record))
    // Return the decrypted shape; the caller already holds the plaintext.
    return { sessionId, content, updatedAt: now, revision: record.revision }
  })
}

/**
 * Loads a session draft. Returns null if no draft exists. Throws
 * `AiSessionLockedError` when the draft is encrypted but the workspace is locked.
 */
export const getDraft = async (sessionId: string): Promise<AiSessionDraft | null> => {
  const record = await readRecord<StoredAiDraft>(AI_DRAFTS_STORE, sessionId)
  if (!record) return null
  // Decode OUTSIDE the transaction.
  const content = await decodeDraftContent(record.content)
  return {
    sessionId: record.sessionId,
    content,
    updatedAt: record.updatedAt,
    revision: record.revision,
  }
}

/** Deletes a session draft. Idempotent. */
export const deleteDraft = async (sessionId: string): Promise<void> => {
  await withStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
}
