/**
 * IndexedDB repository for research receipts (#1459, Plan 300).
 *
 * A receipt lives beside the durable AI sessions it belongs to, in the same
 * database (`dks-ai-sessions`), rather than in a third transcript format or a
 * second localStorage corpus. The record keeps `id`, `sessionId` and timestamps
 * as plaintext so receipts can be listed and cascaded on session delete, while
 * the receipt body goes through the same at-rest codec as a session body
 * (`ai-session-at-rest.ts`): encrypted when a corpus key is held, refused when
 * the workspace is encrypted and locked, plaintext when encryption is off.
 *
 * Boundaries:
 *
 * - Writes validate with `parseResearchReceipt` first, so a receipt that cannot
 *   be read back is never stored.
 * - Reads validate the decoded body and never trust it: a record from another
 *   schema version is rejected by name instead of being read as the current one.
 * - A corrupt record is skipped by `listResearchReceipts` (logged at error
 *   level, so it stays diagnosable) instead of hiding every healthy receipt.
 * - Documentation and code never claim a refetch: nothing here touches the
 *   network, so replaying a receipt offline is the same as reading it.
 */

import { logger } from '@/lib/logging/logger'
import {
  parseResearchReceipt,
  type ResearchReceipt,
  type ResearchReceiptRejection,
} from '@/lib/ai/research-receipt'
import {
  RESEARCH_RECEIPTS_STORE,
  readAiSessionsRecord,
  requestPromise,
  withAiSessionsStore,
} from './ai-session-idb'
import { decodeReceiptBody, encodeReceiptBody, type StoredReceiptBody } from './ai-session-at-rest'

/** Subsystem tag for research-receipt repository logs. */
const log = logger.child({ area: 'store' })

/** Object store holding research receipts. */
export { RESEARCH_RECEIPTS_STORE } from './ai-session-idb'
/** Closes the shared connection so a reload can be simulated (tests). */
export { closeAiSessionsDatabase } from './ai-session-idb'

/** Raw stored receipt record; `body` may be an encrypted envelope. */
interface StoredResearchReceipt {
  id: string
  /** Owning session, or null for an ephemeral (unsaved) conversation. */
  sessionId: string | null
  createdAt: string
  updatedAt: string
  body: StoredReceiptBody
}

/** Human-readable reason for refusing to store an invalid receipt. */
const rejectionMessage = (reason: ResearchReceiptRejection): string => {
  if (reason === 'unsupported-version') return 'unsupported schema version'
  return `invalid shape (${reason})`
}

/** Options for {@link listResearchReceipts}. */
export interface ListResearchReceiptsOptions {
  /** Filter to one session (null selects ephemeral receipts); omit for all. */
  sessionId?: string | null
}

/**
 * Stores a receipt, creating or replacing the record with the same id.
 *
 * The receipt is validated before anything is written: an invalid shape or an
 * unknown schema version throws instead of landing an unreadable record.
 */
export const saveResearchReceipt = async (receipt: ResearchReceipt): Promise<void> => {
  const parsed = parseResearchReceipt(receipt)
  if (!parsed.ok) {
    log.error('Refusing to store an invalid research receipt', {
      receiptId: (receipt as { id?: unknown }).id,
      reason: parsed.reason,
    })
    throw new Error(`refusing to store a research receipt: ${rejectionMessage(parsed.reason)}`)
  }
  const valid = parsed.receipt
  // Encode OUTSIDE the transaction; throws AiSessionWriteBlockedError when locked.
  const body = await encodeReceiptBody(valid)
  const record: StoredResearchReceipt = {
    id: valid.id,
    sessionId: valid.sessionId,
    createdAt: valid.createdAt,
    updatedAt: valid.updatedAt,
    body,
  }
  await withAiSessionsStore(RESEARCH_RECEIPTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.put(record))
  })
}

/** Decodes and validates one stored record; null when it is not a receipt. */
const decodeRecord = async (
  record: StoredResearchReceipt,
): Promise<ResearchReceipt | null> => {
  // Decode OUTSIDE the transaction: WebCrypto would otherwise let it go inactive.
  const body = await decodeReceiptBody(record.body)
  const parsed = parseResearchReceipt(body)
  if (!parsed.ok) {
    log.error('Skipping an invalid stored research receipt', {
      receiptId: record.id,
      reason: parsed.reason,
    })
    return null
  }
  return parsed.receipt
}

/**
 * Loads one receipt by id. Returns null when absent; throws when the stored body
 * is not a receipt (a corrupt record must be visible, not silently dropped) and
 * when the workspace is encrypted and locked.
 */
export const getResearchReceipt = async (id: string): Promise<ResearchReceipt | null> => {
  const record = await readAiSessionsRecord<StoredResearchReceipt>(RESEARCH_RECEIPTS_STORE, id)
  if (!record) return null
  const receipt = await decodeRecord(record)
  if (receipt === null) {
    throw new Error(`the stored research receipt ${id} is not a valid research receipt`)
  }
  return receipt
}

/**
 * Lists receipts newest first, optionally for one session. Receipts that no
 * longer validate are skipped and logged, so one bad record cannot hide the
 * rest of the audit trail.
 */
export const listResearchReceipts = async (
  options: ListResearchReceiptsOptions = {},
): Promise<ResearchReceipt[]> => {
  const records = await withAiSessionsStore(RESEARCH_RECEIPTS_STORE, 'readonly', async (store) =>
    requestPromise(store.getAll() as IDBRequest<StoredResearchReceipt[]>),
  )
  const selected =
    options.sessionId === undefined
      ? records
      : records.filter((record) => record.sessionId === options.sessionId)
  const receipts: ResearchReceipt[] = []
  for (const record of selected) {
    const receipt = await decodeRecord(record)
    if (receipt !== null) receipts.push(receipt)
  }
  // Newest turn first; the id breaks ties so the order is deterministic.
  return receipts.sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  )
}

/** Deletes one receipt. Idempotent — an absent id is a no-op. */
export const deleteResearchReceipt = async (id: string): Promise<void> => {
  await withAiSessionsStore(RESEARCH_RECEIPTS_STORE, 'readwrite', async (store) => {
    await requestPromise(store.delete(id))
  })
}

/**
 * Deletes every receipt belonging to a session. Called when the session itself
 * is deleted, so a discarded transcript never leaves its evidence behind.
 * Idempotent.
 */
export const deleteResearchReceiptsForSession = async (sessionId: string): Promise<void> => {
  await withAiSessionsStore(RESEARCH_RECEIPTS_STORE, 'readwrite', async (store) => {
    const records = await requestPromise(
      store.getAll() as IDBRequest<StoredResearchReceipt[]>,
    )
    for (const record of records) {
      if (record.sessionId === sessionId) await requestPromise(store.delete(record.id))
    }
  })
  log.info('Research receipts deleted with their session', { sessionId })
}
