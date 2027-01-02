/**
 * At-rest codec for AI session bodies and drafts (#1446, Plan 287 PR 3).
 *
 * When workspace at-rest encryption (ADR 048) is enabled, session turn bodies
 * and draft content are encrypted with the in-memory corpus key; session
 * descriptors (id, title, timestamps, turnCount) stay plaintext so the
 * switcher can list sessions. The codec mirrors `canonical-storage-at-rest.ts`:
 *
 * - Write shape is decided by key presence, not the flag: a held key encrypts.
 * - With the flag on but no key (locked), writes are refused — never plaintext.
 * - An encrypted body read while locked throws `AiSessionLockedError`.
 * - A plaintext body (encryption off, or a legacy record predating encryption)
 *   is readable unless the workspace is locked. Unlike the canonical corpus,
 *   AI sessions have no enable-time migration (the at-rest flow only touches the
 *   canonical library), so refusing plaintext reads would strand every existing
 *   session. Instead a legacy plaintext body is returned while unlocked and
 *   re-encrypted on the next write (migration-on-write); while locked, nothing
 *   is read.
 *
 * This module only converts values; it never touches IndexedDB. Callers must
 * run it OUTSIDE an IndexedDB transaction — WebCrypto awaits would let the
 * transaction go inactive before a follow-up request.
 */

import {
  decryptAtRestWithKey,
  encryptAtRestWithKey,
  isAtRestEnvelope,
  type AtRestEnvelope,
} from './at-rest-crypto'
import {
  getAtRestSessionKey,
  getAtRestSessionSalt,
  isAtRestEncryptionEnabled,
} from './at-rest-session'
import type { AiTurn } from './ai-session-types'
import type { ResearchReceipt } from '@/lib/ai/research-receipt'

/** Raised when an encrypted body is read while the workspace is locked. */
export class AiSessionLockedError extends Error {
  constructor(message = 'the workspace is locked; unlock it to read this session') {
    super(message)
    this.name = 'AiSessionLockedError'
  }
}

/** Raised when a write would land plaintext while encryption is enabled but locked. */
export class AiSessionWriteBlockedError extends Error {
  constructor(message = 'the workspace is encrypted and locked; unlock it to save sessions') {
    super(message)
    this.name = 'AiSessionWriteBlockedError'
  }
}

/** Stored form of a session body: plaintext turns, or an encrypted envelope. */
export type StoredSessionBody = AiTurn[] | AtRestEnvelope
/** Stored form of a draft's content: plaintext string, or an encrypted envelope. */
export type StoredDraftContent = string | AtRestEnvelope
/**
 * Stored form of a research receipt body: the plaintext receipt object, or an
 * encrypted envelope. The type is `unknown` on read because the repository
 * validates it with the receipt schema before trusting it (#1459).
 */
export type StoredReceiptBody = unknown

/**
 * Encodes a JSON value for storage: encrypted when a session key is held,
 * plaintext when encryption is off, and refused when encryption is enabled but
 * the workspace is locked (fail closed).
 */
const encodeValue = async (value: unknown): Promise<unknown> => {
  const key = getAtRestSessionKey()
  if (key === null) {
    if (isAtRestEncryptionEnabled()) throw new AiSessionWriteBlockedError()
    return value
  }
  const salt = getAtRestSessionSalt()
  if (salt === null) throw new Error('the at-rest session key has no corpus salt')
  return encryptAtRestWithKey(value, key, salt)
}

/**
 * Decodes a stored value. Encrypted bodies require the session key and are
 * refused while locked. Plaintext bodies (encryption off, or legacy records)
 * are returned unless the workspace is locked — when locked, nothing is read.
 * Decryption is authenticated (AES-GCM), so a tampered or wrong-key body fails
 * here rather than yielding corrupt data.
 */
const decodeValue = async (stored: unknown, what: string): Promise<unknown> => {
  const key = getAtRestSessionKey()
  if (isAtRestEnvelope(stored)) {
    if (key === null) throw new AiSessionLockedError()
    const outcome = await decryptAtRestWithKey(stored, key)
    if (!outcome.ok) {
      throw new Error(`the stored ${what} could not be decrypted: ${outcome.message}`)
    }
    return outcome.value
  }
  // Plaintext body. Readable unless the workspace is encrypted and locked.
  if (key === null && isAtRestEncryptionEnabled()) throw new AiSessionLockedError()
  return stored
}

/** Encodes a session's turns for storage. */
export const encodeSessionBody = async (turns: AiTurn[]): Promise<StoredSessionBody> =>
  (await encodeValue(turns)) as StoredSessionBody

/**
 * Decodes a stored session body into turns. Bounds-checked: the authenticated
 * plaintext must still be a turn list, so a malformed record fails visibly.
 */
export const decodeSessionBody = async (body: StoredSessionBody): Promise<AiTurn[]> => {
  const value = await decodeValue(body, 'session body')
  if (!Array.isArray(value)) {
    throw new Error('the stored session body is not a turn list')
  }
  return value as AiTurn[]
}

/** Encodes a draft's text content for storage. */
export const encodeDraftContent = async (content: string): Promise<StoredDraftContent> =>
  (await encodeValue(content)) as StoredDraftContent

/**
 * Encodes a research receipt for storage under the same rules as a session
 * body: encrypted when a corpus key is held, refused when the workspace is
 * encrypted and locked, plaintext when encryption is off (#1459).
 */
export const encodeReceiptBody = async (receipt: ResearchReceipt): Promise<StoredReceiptBody> =>
  encodeValue(receipt)

/**
 * Decodes a stored research receipt body. The value is returned unvalidated on
 * purpose: the repository parses it with `ResearchReceiptSchema`, so a record
 * written by another version is rejected there rather than trusted here.
 */
export const decodeReceiptBody = async (stored: StoredReceiptBody): Promise<unknown> =>
  decodeValue(stored, 'research receipt')

/** Decodes a stored draft body into its text content. */
export const decodeDraftContent = async (stored: StoredDraftContent): Promise<string> => {
  const value = await decodeValue(stored, 'draft')
  if (typeof value !== 'string') {
    throw new Error('the stored draft content is not a string')
  }
  return value
}
