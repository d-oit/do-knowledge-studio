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
import {
  AI_DRAFTS_STORE,
  AI_SESSIONS_STORE,
  readAiSessionsRecord,
  requestPromise,
  withAiSessionsStore,
} from './ai-session-idb'
import { deleteResearchReceiptsForSession } from './research-receipt-repository'

/** Subsystem tag for AI-session repository logs. */
const log = logger.child({ area: 'store' })

/** IndexedDB database holding AI session records (see `ai-session-idb.ts`). */
export { AI_SESSIONS_DB_NAME, AI_SESSIONS_DB_VERSION, AI_DRAFTS_STORE, AI_SESSIONS_STORE } from './ai-session-idb'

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
  await withAiSessionsStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.put(record))
  })
  log.info('AI session created', { sessionId: descriptor.id })
  return descriptor
}

/** Lists all session descriptors, most recently updated first. */
export const listSessions = async (): Promise<AiSessionDescriptor[]> => {
  return withAiSessionsStore(AI_SESSIONS_STORE, 'readonly', async (store) => {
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
  const record = await readAiSessionsRecord<StoredAiSession>(AI_SESSIONS_STORE, sessionId)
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
  return withAiSessionsStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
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
  await withAiSessionsStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
  await withAiSessionsStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
  // A research receipt is evidence for its turn; deleting the session discards
  // its receipts with it, so no orphaned audit record outlives the transcript.
  await deleteResearchReceiptsForSession(sessionId)
  log.info('AI session deleted', { sessionId })
}

/** Appends a turn to a session, updating turnCount and updatedAt. */
export const addTurn = async (sessionId: string, turn: AiTurn): Promise<void> => {
  const record = await readAiSessionsRecord<StoredAiSession>(AI_SESSIONS_STORE, sessionId)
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
  await withAiSessionsStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.put({ descriptor, turns: body } satisfies StoredAiSession))
  })
}

/** Replaces all turns in a session (used when loading a saved transcript). */
export const setTurns = async (sessionId: string, turns: AiTurn[]): Promise<void> => {
  // Encode OUTSIDE the transaction; throws AiSessionWriteBlockedError when locked.
  const body = await encodeSessionBody(turns)
  await withAiSessionsStore(AI_SESSIONS_STORE, 'readwrite', async (store) => {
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
  return withAiSessionsStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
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
  const record = await readAiSessionsRecord<StoredAiDraft>(AI_DRAFTS_STORE, sessionId)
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
  await withAiSessionsStore(AI_DRAFTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(sessionId))
  })
}
