/**
 * Canonical IndexedDB persistence for the studio corpus (Issue #1036).
 *
 * Zustand remains the in-memory UI store. This module supplies the
 * `PersistStorage` adapter that keeps the large `{ state, version }` envelope in
 * IndexedDB via structured clone, plus a small localStorage metadata envelope
 * for boot diagnostics and schema-version checks. The write path, per-write
 * results, and record utilities live in `canonical-storage-write.ts`.
 *
 * The legacy localStorage envelope is moved once, atomically:
 *   1. read and parse the legacy envelope;
 *   2. write it to IndexedDB;
 *   3. read it back and compare;
 *   4. write the metadata envelope;
 *   5. only then remove the legacy live key.
 *
 * Any failure leaves the legacy bytes untouched and keeps this session on the
 * legacy fallback, because losing the only copy is worse than staying on a
 * slower store for one session. A version mismatch is never migrated eagerly:
 * zustand's migration/refusal path must decide first, and canonical writes from
 * that path move the migrated envelope when it succeeds.
 *
 * At-rest encryption (ADR 048, issue #1162) sits on top of the same record: when
 * a session key is held, writes store an authenticated envelope and reads
 * decrypt it. Encryption enabled but locked is a distinct mode — reads return
 * null without hydrating, and writes are dropped rather than falling back to
 * plaintext. A wrong key, a tampered envelope, or an unsupported version throws,
 * which is what routes the refusal through the store's fail-closed path.
 */
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import { STUDIO_STORAGE_KEY } from './hydration'
import {
  CANONICAL_DB_NAME,
  CANONICAL_OBJECT_STORE,
  CANONICAL_RECORD_KEY,
  deleteCanonicalDatabase,
  deleteIndexedEnvelope,
  readIndexedRawRecord,
} from './canonical-storage-idb'
import { decodeCanonicalRecord } from './canonical-storage-at-rest'
import {
  CANONICAL_META_FORMAT_VERSION,
  CANONICAL_META_KEY,
  getSafeLocalStorage,
  readMetadata,
} from './canonical-storage-meta'
import {
  CANONICAL_MIGRATION_BACKUP_KEY,
  migrateLegacyEnvelope,
  parseLegacyEnvelope,
} from './canonical-storage-legacy'
import { hasAtRestSessionKey, isAtRestEncryptionEnabled } from './at-rest-session'
import { quarantinePayload } from './hydration-quarantine'
import { logger } from '@/lib/logging/logger'
import { setStatus } from './canonical-storage-status'
import {
  cacheRawEnvelope,
  enqueueCanonicalWrite,
  readLegacyRaw,
  resetCanonicalWriteRoutingForTests,
  resetLockedWriteWarning,
  setLegacyPreferred,
  whenCanonicalWriteSettles,
} from './canonical-storage-write'

export { CANONICAL_DB_NAME, CANONICAL_OBJECT_STORE, CANONICAL_RECORD_KEY }
export { CANONICAL_META_KEY, CANONICAL_MIGRATION_BACKUP_KEY, CANONICAL_META_FORMAT_VERSION }
export { getCanonicalStorageStatus, subscribeToCanonicalStorageStatus } from './canonical-storage-status'
export type { CanonicalStorageMode, CanonicalStorageStatus } from './canonical-storage-status'
export type { CanonicalMetadata } from './canonical-storage-meta'
export { HYDRATION_PENDING_WRITE_ERROR } from './hydration-guard'
export {
  deleteCanonicalRecord,
  getCanonicalRawEnvelope,
  hasCanonicalStoredEnvelope,
  persistCanonicalEnvelope,
  readCanonicalEnvelope,
  readCanonicalPersistedEnvelope,
  retryCanonicalPersist,
  whenCanonicalWriteSettles,
  writeCanonicalPlaintextRecord,
} from './canonical-storage-write'
export type { CanonicalWriteResult } from './canonical-storage-write'

/** Subsystem tag for canonical-storage logs. */
const log = logger.child({ area: 'store' })

/**
 * Bounded reset convergence: each round drains the write queue, deletes the
 * database, and reads back; a straggler that lands between delete and read
 * is removed by the next round. NOTE: `RESET_DRAIN_ROUNDS` bounds only the
 * delete/read-back rounds — `whenCanonicalWriteSettles()` itself has no
 * timeout and will hang if a queued write's promise never resolves (e.g. a
 * deferred test mock). A timeout-bounded drain belongs to finding 18's
 * queue-semantics work; this reset is tests-only, so a hang surfaces as a
 * test timeout in the file that created the stuck write, not in production.
 */
const RESET_DRAIN_ROUNDS = 3

/** Run the legacy migration with this module's routing hooks. */
const runLegacyMigration = (raw: string): Promise<StorageValue<unknown> | null> =>
  migrateLegacyEnvelope(raw, {
    onStatus: (nextMode, reason = null) => setStatus(nextMode, reason),
    onLegacyFallback: () => {
      setLegacyPreferred(true)
    },
  })

/**
 * Canonical Zustand storage adapter.
 *
 * `getItem` is async; zustand's persist middleware supports promise-returning
 * storage. `setItem` deliberately reports failures through the write path's
 * status and per-write result instead of rejecting an unobserved promise:
 * IndexedDB transactions are atomic, so the previous record remains the last
 * good corpus and is never overwritten by a partial write.
 */
export const canonicalStudioStorage: PersistStorage<unknown> = {
  getItem: async (name: string): Promise<StorageValue<unknown> | null> => {
    if (name !== STUDIO_STORAGE_KEY) return null
    // Server rendering has no browser storage. Returning null keeps the seed
    // state for SSR without logging a false storage failure on every request.
    if (typeof window === 'undefined' && typeof indexedDB === 'undefined') return null

    // Locked: the corpus exists but this session holds no key. Returning null
    // keeps the store on seed state WITHOUT latching a hydration refusal, so an
    // unlock later in the same page can rehydrate. Writes stay blocked by the
    // setItem guard below; nothing here may touch the encrypted record.
    const encrypted = isAtRestEncryptionEnabled()
    if (encrypted && !hasAtRestSessionKey()) {
      resetLockedWriteWarning()
      cacheRawEnvelope(null, null)
      setStatus('locked', 'the encrypted workspace is locked')
      return null
    }

    // A legacy plaintext envelope is not even read while encryption is enabled:
    // hydrating it would bypass the setting, and the enable migration removes it
    // only after the encrypted record has been verified.
    const legacyRaw = encrypted ? null : readLegacyRaw()
    const metadata = readMetadata()

    let record: unknown = null
    try {
      record = await readIndexedRawRecord()
    } catch (error) {
      // A previous canonical store means unreadable IDB data is a fail-closed
      // condition, not a fresh install. Let zustand surface the read failure so
      // the store blocks writes and the UI reports the refusal.
      if (metadata !== null) throw error
      setLegacyPreferred(true)
      log.warn('IndexedDB is unavailable; using the legacy studio store', { error })
    }

    if (record !== null) {
      const outcome = await decodeCanonicalRecord(record)
      if (!outcome.ok) {
        // Cache the exact bytes (ciphertext when encrypted) for quarantine, then
        // fail closed: no plaintext fallback, no overwrite, no partial value.
        // Preserving the refusal here matters: the store's own refusal path runs
        // after this throws, and it needs a copy whose bytes are ciphertext, not
        // a decrypted corpus (ADR 048 §5).
        cacheRawEnvelope(null, outcome.quarantineRaw)
        if (outcome.quarantineRaw !== null) {
          quarantinePayload(outcome.message, outcome.quarantineRaw)
        }
        throw new Error(outcome.message)
      }
      cacheRawEnvelope(outcome.value, outcome.quarantineRaw)
      setStatus('indexeddb')
      return outcome.value
    }

    if (encrypted) {
      // A genuinely empty encrypted workspace: no record to decrypt. Not a
      // refusal (there is nothing to protect) and never a plaintext fallback.
      cacheRawEnvelope(null, null)
      setStatus('indexeddb')
      return null
    }

    if (legacyRaw !== null) {
      const migrated = await runLegacyMigration(legacyRaw)
      if (migrated !== null) {
        cacheRawEnvelope(migrated, legacyRaw)
        return migrated
      }
      try {
        const parsed = parseLegacyEnvelope(legacyRaw)
        cacheRawEnvelope(parsed, legacyRaw)
        setStatus('legacy-fallback', 'legacy envelope left in localStorage')
        return parsed
      } catch (error) {
        // Mirror createJSONStorage's behavior: unreadable bytes reject the
        // hydration chain, which the store records as a fail-closed refusal.
        cacheRawEnvelope(null, legacyRaw)
        throw error
      }
    }

    cacheRawEnvelope(null, null)
    setStatus(
      typeof indexedDB === 'undefined' ? 'legacy-fallback' : 'indexeddb',
      typeof indexedDB === 'undefined' ? 'IndexedDB unavailable; using localStorage' : null,
    )
    return null
  },

  setItem: async (_name: string, value: StorageValue<unknown>): Promise<void> => {
    // The result is deliberately dropped here: zustand never observes this
    // promise, and an unobserved rejection would be a crash-in-waiting.
    // Failures surface through the storage status and the per-write result API,
    // which restore verification and the retry banner consume (#1326, #1327).
    await enqueueCanonicalWrite(value)
  },

  removeItem: async (name: string): Promise<void> => {
    if (name !== STUDIO_STORAGE_KEY) return
    try {
      await deleteIndexedEnvelope()
    } catch (error) {
      log.warn('Failed to remove the canonical studio envelope', { error })
    }
    const storage = getSafeLocalStorage()
    try {
      storage?.removeItem(STUDIO_STORAGE_KEY)
      storage?.removeItem(CANONICAL_META_KEY)
    } catch (error) {
      log.warn('Failed to remove legacy studio storage keys', { error })
    }
    cacheRawEnvelope(null, null)
    setStatus('indexeddb')
  },
}

/** Delete the canonical database and clear adapter state (tests only). */
export const resetCanonicalStorageForTests = async (): Promise<void> => {
  // Straggler writes from the previous test can still be queued when the
  // reset runs, and a write that lands after `deleteCanonicalDatabase`
  // recreates the database with a record the next test does not expect
  // (plan 264 finding 18; observed as intermittent data-suite flakes).
  // Drain, delete, and re-check until a post-delete read is empty; each
  // iteration also captures writes enqueued during the previous delete.
  for (let round = 0; round < RESET_DRAIN_ROUNDS; round++) {
    await whenCanonicalWriteSettles()
    await deleteCanonicalDatabase()
    if ((await readIndexedRawRecord()) === null) break
  }
  resetCanonicalWriteRoutingForTests()
  setStatus('unavailable')
}
