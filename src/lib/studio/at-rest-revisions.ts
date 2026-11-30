/**
 * At-rest migration for stored entity revisions (ADR 048, issue #1162).
 *
 * The canonical envelope and the revision store have to move together: leaving
 * a plaintext history behind while the current corpus is encrypted protects
 * nothing, because every earlier version of a note is still readable.
 *
 * Ordering, same as the canonical record:
 *   1. read every stored record;
 *   2. encrypt (or decrypt) and verify each result in memory — the exact bytes
 *      that will be written;
 *   3. replace them in ONE transaction, so no partial state exists;
 *   4. read back and verify; on any mismatch restore the originals from memory.
 *
 * The originals are held in memory for the whole operation, which is what makes
 * step 4 a rollback rather than a hope.
 */
import { EntityRevisionSchema, type EntityRevision } from './revision-model'
import {
  readAllRevisionRecords,
  writeRevisionRecords,
} from './canonical-storage-idb'
import {
  decryptAtRestWithKey,
  encryptAtRestWithKey,
} from './at-rest-crypto'
import { getAtRestSessionKey, getAtRestSessionSalt } from './at-rest-session'
import { isEncryptedRevisionRecord, type EncryptedRevisionRecord, type RevisionSummary } from './revision-storage'
import { sameJson } from './canonical-storage-at-rest'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for revision-migration logs. */
const log = logger.child({ area: 'store' })
const MALFORMED_REVISION_ENTITY_ID = ''
const MALFORMED_REVISION_CREATED_AT = '1970-01-01T00:00:00.000Z'
const MALFORMED_REVISION_BYTES = 0

/** Outcome of moving revision history between plaintext and ciphertext. */
export type RevisionMigrationOutcome =
  | { ok: true; migrated: number }
  | { ok: false; error: string }

/** Returns index metadata for a valid revision or an opaque malformed record. */
const revisionMetadata = (
  record: unknown,
  revision: EntityRevision | null,
): RevisionSummary | null => {
  if (revision !== null) {
    return {
      id: revision.id,
      entityId: revision.entityId,
      createdAt: revision.createdAt,
      bytes: revision.bytes,
    }
  }
  if (typeof record !== 'object' || record === null || Array.isArray(record)) return null
  if (!('id' in record) || typeof record.id !== 'string') return null
  return {
    id: record.id,
    entityId:
      'entityId' in record && typeof record.entityId === 'string'
        ? record.entityId
        : MALFORMED_REVISION_ENTITY_ID,
    createdAt:
      'createdAt' in record && typeof record.createdAt === 'string'
        ? record.createdAt
        : MALFORMED_REVISION_CREATED_AT,
    bytes:
      'bytes' in record &&
      typeof record.bytes === 'number' &&
      Number.isInteger(record.bytes) &&
      record.bytes >= 0
        ? record.bytes
        : MALFORMED_REVISION_BYTES,
  }
}

/**
 * Encrypts every plaintext revision, including malformed JSON records.
 *
 * Malformed values with a stable string id are preserved inside the encrypted
 * payload and hidden from history views. Values that cannot be serialized or
 * indexed safely abort before any write; the caller must not claim encryption
 * succeeded while leaving those bytes in plaintext.
 */
export const encryptStoredRevisions = async (): Promise<RevisionMigrationOutcome> => {
  const key = getAtRestSessionKey()
  if (key === null) return { ok: false, error: 'the encrypted workspace is locked' }
  const salt = getAtRestSessionSalt()
  if (salt === null) return { ok: false, error: 'the at-rest session key has no corpus salt' }

  let records: unknown[]
  try {
    records = await readAllRevisionRecords()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'revision read failed' }
  }
  const plaintext = records.filter((record) => !isEncryptedRevisionRecord(record))
  if (plaintext.length === 0) return { ok: true, migrated: 0 }

  const encrypted: EncryptedRevisionRecord[] = []
  const originalsById = new Map<string, unknown>()
  for (const record of plaintext) {
    const parsed = EntityRevisionSchema.safeParse(record)
    const metadata = revisionMetadata(record, parsed.success ? parsed.data : null)
    if (metadata === null) {
      return {
        ok: false,
        error: 'a malformed plaintext revision has no stable string id and cannot be encrypted safely',
      }
    }
    const atRest = await encryptAtRestWithKey(record, key, salt)
    const checked = await decryptAtRestWithKey(atRest, key)
    if (!checked.ok || !sameJson(checked.value, record)) {
      return { ok: false, error: 'a revision could not be verified after encryption' }
    }
    encrypted.push({ ...metadata, atRest })
    originalsById.set(metadata.id, record)
  }

  try {
    await writeRevisionRecords(encrypted)
    const readBack = await readAllRevisionRecords()
    for (const expected of encrypted) {
      const stored = readBack.find(
        (record) => isEncryptedRevisionRecord(record) && record.id === expected.id,
      )
      const original = originalsById.get(expected.id)
      if (!isEncryptedRevisionRecord(stored) || original === undefined) {
        await writeRevisionRecords(plaintext)
        return { ok: false, error: 'revision read-back verification failed; history restored' }
      }
      const decoded = await decryptAtRestWithKey(stored.atRest, key)
      if (!decoded.ok || !sameJson(decoded.value, original)) {
        await writeRevisionRecords(plaintext)
        return { ok: false, error: 'revision read-back verification failed; history restored' }
      }
    }
    return { ok: true, migrated: encrypted.length }
  } catch (error) {
    log.error('Failed to encrypt stored entity revisions', { error })
    try {
      await writeRevisionRecords(plaintext)
    } catch (restoreError) {
      log.error('Failed to restore plaintext revisions after a failed encryption', {
        error: restoreError,
      })
      return {
        ok: false,
        error: 'revision encryption failed and the plaintext history could not be restored',
      }
    }
    return { ok: false, error: error instanceof Error ? error.message : 'revision migration failed' }
  }
}

/**
 * Decrypts every stored revision, used by the disable-encryption migration.
 *
 * Raw malformed payloads are restored exactly as stored before encryption.
 * Refuses before writing anything if a single ciphertext cannot be decrypted.
 */
export const decryptStoredRevisions = async (): Promise<RevisionMigrationOutcome> => {
  const key = getAtRestSessionKey()
  if (key === null) return { ok: false, error: 'the encrypted workspace is locked' }

  let records: unknown[]
  try {
    records = await readAllRevisionRecords()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'revision read failed' }
  }
  const encrypted = records.filter(isEncryptedRevisionRecord)
  if (encrypted.length === 0) return { ok: true, migrated: 0 }

  const decrypted: unknown[] = []
  for (const record of encrypted) {
    const outcome = await decryptAtRestWithKey(record.atRest, key)
    if (!outcome.ok) {
      return {
        ok: false,
        error: 'a stored revision could not be decrypted; the workspace stays encrypted',
      }
    }
    decrypted.push(outcome.value)
  }

  try {
    await writeRevisionRecords(decrypted)
    const readBack = await readAllRevisionRecords()
    for (const [index, expected] of encrypted.entries()) {
      const original = decrypted[index]
      const stored = readBack.find(
        (record) =>
          !isEncryptedRevisionRecord(record) &&
          typeof record === 'object' &&
          record !== null &&
          !Array.isArray(record) &&
          'id' in record &&
          record.id === expected.id,
      )
      if (stored === undefined || !sameJson(stored, original)) {
        await writeRevisionRecords(encrypted)
        return { ok: false, error: 'revision read-back verification failed; history restored' }
      }
    }
    return { ok: true, migrated: decrypted.length }
  } catch (error) {
    log.error('Failed to decrypt stored entity revisions', { error })
    try {
      await writeRevisionRecords(encrypted)
    } catch (restoreError) {
      log.error('Failed to restore encrypted revisions after a failed decryption', {
        error: restoreError,
      })
      return {
        ok: false,
        error: 'revision decryption failed and the encrypted history could not be restored',
      }
    }
    return { ok: false, error: error instanceof Error ? error.message : 'revision migration failed' }
  }
}
