/**
 * Canonical-envelope write path and read-back utilities (Issues #1326, #1327).
 *
 * Extracted from `canonical-storage.ts` (which keeps the adapter's reads and
 * routing) so both stay within the file-size budget. This module owns:
 *
 * - the serialized write queue with per-write results (`{ ok, verified,
 *   error }`), reported only after transaction completion AND a verified
 *   read-back;
 * - session write routing state (legacy preference, retry envelope, warning
 *   latch) and the raw-envelope cache the quarantine path reads;
 * - stateless record utilities shared with the migration code.
 *
 * A FAILED canonical write is deliberately not sticky (#1326): latching the
 * legacy key after one transient failure redirects every later save to
 * plaintext localStorage while the older IndexedDB record still wins the next
 * load. The session stays on IndexedDB, the status reports `write-failed`, and
 * `retryCanonicalPersist` can land the newest envelope.
 */
import type { StateStorage, StorageValue } from 'zustand/middleware'
import { STUDIO_STORAGE_KEY } from './hydration'
import { getGuardedStorage, isSyncBlocked } from './hydration-guard'
import {
  AtRestWriteBlockedError,
  decodeCanonicalRecord,
  encodeCanonicalRecord,
  sameJson,
  verifyCanonicalRecord,
} from './canonical-storage-at-rest'
import {
  readIndexedRawRecord,
  writeIndexedRawRecord,
  deleteIndexedEnvelope,
} from './canonical-storage-idb'
import { getSafeLocalStorage, writeMetadata } from './canonical-storage-meta'
import { parseLegacyEnvelope, removeLegacyAfterVerifiedWrite } from './canonical-storage-legacy'
import { isAtRestEnvelope } from './at-rest-crypto'
import { hasAtRestSessionKey, isAtRestEncryptionEnabled, isAtRestUnlockInFlight } from './at-rest-session'
import { getCanonicalStorageStatus, setStatus } from './canonical-storage-status'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for canonical-storage write-path logs. */
const log = logger.child({ area: 'store' })

/**
 * Sticky legacy routing for a session where IndexedDB is unavailable or a
 * migration failed. A version-mismatch read is NOT sticky: zustand's migration
 * path runs next and its successful write must move the envelope to IDB.
 */
let preferLegacy = false
/** The newest envelope this session attempted to persist, for retry (#1326). */
let latestEnvelope: StorageValue<unknown> | null = null
/**
 * Log the locked-workspace write refusal once per lock, not once per keystroke.
 * Reset when a write succeeds, which can only happen with a key installed.
 */
let lockedWriteWarned = false
/**
 * Log the unlock-window write refusal once per unlock, not once per keystroke.
 * Kept separate from `lockedWriteWarned` so a refused unlock-window write does
 * not silence the next genuine locked-workspace warning.
 */
let unlockWriteWarned = false

let cachedRaw: string | null = null
let hasCachedEnvelope = false

/** Whether this session is stuck routing writes to the legacy key. */
export const isLegacyPreferred = (): boolean => preferLegacy

/** Sticks (or clears) the session's legacy routing; startup fallbacks only. */
export const setLegacyPreferred = (preferred: boolean): void => {
  preferLegacy = preferred
}

/** Clears the locked-write warning latch so the next lock warns once again. */
export const resetLockedWriteWarning = (): void => {
  lockedWriteWarned = false
  unlockWriteWarned = false
}

/** Read the legacy Zustand envelope verbatim. */
export const readLegacyRaw = (): string | null => {
  const storage = getSafeLocalStorage()
  if (storage === null) return null
  // A read failure is deliberately propagated: zustand turns it into the
  // store's fail-closed refusal path instead of treating blocked storage as a
  // first run that is safe to overwrite.
  return storage.getItem(STUDIO_STORAGE_KEY)
}

/** Persist writes to the legacy key through the fail-closed guard. */
const legacyStorage = (): StateStorage | null => {
  try {
    return getGuardedStorage()
  } catch {
    return null
  }
}

/**
 * Cache raw bytes for the synchronous quarantine path.
 *
 * A refused record has no value but DOES have bytes worth preserving — the
 * refusal path reads them back to quarantine them. Dropping `raw` whenever the
 * value is null would silently lose the only copy this page could offer.
 */
export const cacheRawEnvelope = (value: StorageValue<unknown> | null, raw: string | null): void => {
  hasCachedEnvelope = value !== null
  cachedRaw = raw ?? (value === null ? null : JSON.stringify(value))
}

/** Last-read canonical envelope bytes, for quarantine without a second read. */
export const getCanonicalRawEnvelope = (): string | null => cachedRaw

/** Whether hydration read a canonical or legacy envelope for this page. */
export const hasCanonicalStoredEnvelope = (): boolean => hasCachedEnvelope

/** Outcome of one canonical persistence attempt (#1327). */
export interface CanonicalWriteResult {
  /** Whether the envelope reached storage at all. */
  ok: boolean
  /** Whether a read-back proved the stored record matches what was written. */
  verified: boolean
  /** Human-readable failure reason, or null on success. */
  error: string | null
}

/** Result reported before any write of this page has settled. */
const UNWRITTEN_RESULT: CanonicalWriteResult = {
  ok: false,
  verified: false,
  error: 'no studio write has settled yet',
}

const writeThroughIndexedDb = async (
  value: StorageValue<unknown>,
  legacyRaw: string,
): Promise<CanonicalWriteResult> => {
  try {
    const record = await encodeCanonicalRecord(value)
    await writeIndexedRawRecord(record)
    // Read back and verify BEFORE removing any plaintext copy. A migration
    // whose ciphertext cannot be decrypted is not a migration.
    const readBack = await readIndexedRawRecord()
    if (!(await verifyCanonicalRecord(value, readBack))) {
      throw new Error('IndexedDB read-back did not match the written record')
    }
    writeMetadata(value)
    removeLegacyAfterVerifiedWrite()
    cacheRawEnvelope(value, isAtRestEnvelope(record) ? JSON.stringify(record) : legacyRaw)
    lockedWriteWarned = false
    unlockWriteWarned = false
    setStatus('indexeddb')
    return { ok: true, verified: true, error: null }
  } catch (error) {
    if (error instanceof AtRestWriteBlockedError) {
      log.warn('Studio is not saving: the encrypted workspace is locked')
      setStatus('locked', error.message)
      return { ok: false, verified: false, error: error.message }
    }
    log.error('Failed to write the canonical studio envelope to IndexedDB', { error })
    // Do NOT latch the legacy key here (#1326) and do not fall through to
    // localStorage: the old IDB record is still the last good corpus, a
    // localStorage copy would silently win on a later fallback read, and in
    // an encrypted workspace a plaintext fallback would defeat the setting.
    // Staying on IndexedDB keeps the next save — and the retry entry point —
    // aimed at the canonical record.
    const message = error instanceof Error ? error.message : 'IndexedDB write failed'
    setStatus('write-failed', message)
    return { ok: false, verified: false, error: message }
  }
}

/** A write that finished synchronously, or the promise it is still running on. */
type WriteLaunch =
  | { settled: true; result: CanonicalWriteResult }
  | { settled: false; promise: Promise<CanonicalWriteResult> }

/**
 * Performs one canonical write, synchronously when the target allows it.
 *
 * The legacy branch writes and verifies within the calling task, so
 * consecutive store actions each land in storage before the next one starts —
 * zustand persist callers and cross-tab readers observe the bytes immediately.
 * The IndexedDB path is inherently async and returns its promise.
 */
const launchCanonicalWrite = (value: StorageValue<unknown>): WriteLaunch => {
  if (isSyncBlocked()) {
    log.warn(
      'Studio is not saving: your stored library could not be loaded, so the ' +
        'temporary workspace is left in memory only.',
    )
    return {
      settled: true,
      result: {
        ok: false,
        verified: false,
        error: 'the workspace is not saving because the stored library could not be loaded',
      },
    }
  }

  const encrypted = isAtRestEncryptionEnabled()
  if (encrypted && !hasAtRestSessionKey()) {
    if (!lockedWriteWarned) {
      log.warn(
        'Studio is not saving: the encrypted workspace is locked, so this ' +
          'session holds no key. Unlock it to save changes; the encrypted ' +
          'library on disk is untouched.',
      )
      lockedWriteWarned = true
    }
    setStatus('locked', 'the encrypted workspace is locked')
    return {
      settled: true,
      result: { ok: false, verified: false, error: 'the encrypted workspace is locked' },
    }
  }

  // An unlock has installed its key but has not rehydrated the corpus yet;
  // the live store still holds the locked (empty) workspace, and persisting
  // it now would encrypt that emptiness over the real encrypted library.
  // A refused write must not become `latestEnvelope`: the retry entry point
  // would otherwise re-offer that stale emptiness after the unlock settles.
  if (encrypted && isAtRestUnlockInFlight()) {
    if (!unlockWriteWarned) {
      log.warn('Studio is not saving: the encrypted library is still being reloaded after unlock')
      unlockWriteWarned = true
    }
    setStatus('locked', 'the encrypted library is still being reloaded')
    return {
      settled: true,
      result: {
        ok: false,
        verified: false,
        error: 'the encrypted library is still being reloaded after unlock',
      },
    }
  }

  latestEnvelope = value

  const legacy = encrypted ? null : legacyStorage()
  const legacyRaw = JSON.stringify(value)

  if (typeof indexedDB !== 'undefined' && !preferLegacy) {
    return { settled: false, promise: writeThroughIndexedDb(value, legacyRaw) }
  }

  if (encrypted) {
    const reason =
      'IndexedDB is unavailable, and an encrypted workspace will not fall back to plaintext'
    setStatus('write-failed', reason)
    return { settled: true, result: { ok: false, verified: false, error: reason } }
  }

  // A null legacy adapter means there is nowhere to write: that is
  // 'unavailable', not a legacy fallback (#1326) — reporting fallback while
  // dropping the write would promise durability that does not exist.
  if (legacy === null) {
    const reason = 'no usable storage adapter is available for the studio envelope'
    setStatus('unavailable', reason)
    return { settled: true, result: { ok: false, verified: false, error: reason } }
  }

  try {
    legacy.setItem(STUDIO_STORAGE_KEY, legacyRaw)
    // The legacy write is verified with the same read-back discipline as the
    // canonical one: a silently dropped write must not report success.
    if (legacy.getItem(STUDIO_STORAGE_KEY) !== legacyRaw) {
      throw new Error('localStorage read-back did not match the written envelope')
    }
    cacheRawEnvelope(value, legacyRaw)
    setStatus('legacy-fallback')
    return { settled: true, result: { ok: true, verified: true, error: null } }
  } catch (error) {
    log.error('Failed to write the legacy studio envelope', { error })
    const message = error instanceof Error ? error.message : 'localStorage write failed'
    setStatus('write-failed', message)
    return { settled: true, result: { ok: false, verified: false, error: message } }
  }
}

/** Awaits one launched write to its result; never rejects. */
const performCanonicalWrite = async (
  value: StorageValue<unknown>,
): Promise<CanonicalWriteResult> => {
  const launch = launchCanonicalWrite(value)
  return launch.settled ? launch.result : launch.promise
}

/** Serializes canonical writes; the tail always settles with the latest result. */
let writeQueue: Promise<CanonicalWriteResult> = Promise.resolve(UNWRITTEN_RESULT)

/** Writes queued or running; zero means a new write can start inline. */
let inFlightWrites = 0

/**
 * Queues one canonical write and returns its result promise.
 *
 * With nothing in flight a synchronous-capable write runs inside the calling
 * task; otherwise it chains behind the queue so writes never interleave. The
 * queue tail always settles with a result, so neither the caller nor later
 * writes observe an unhandled rejection.
 */
export const enqueueCanonicalWrite = (
  value: StorageValue<unknown>,
): Promise<CanonicalWriteResult> => {
  const settle = (run: Promise<CanonicalWriteResult>): Promise<CanonicalWriteResult> => {
    writeQueue = run.then(
      (result) => {
        inFlightWrites -= 1
        return result
      },
      (error: unknown): CanonicalWriteResult => {
        inFlightWrites -= 1
        return {
          ok: false,
          verified: false,
          error: error instanceof Error ? error.message : 'studio write failed',
        }
      },
    )
    return run
  }

  if (inFlightWrites === 0) {
    const launch = launchCanonicalWrite(value)
    if (launch.settled) {
      writeQueue = Promise.resolve(launch.result)
      return Promise.resolve(launch.result)
    }
    inFlightWrites = 1
    return settle(launch.promise)
  }
  inFlightWrites += 1
  return settle(writeQueue.then(() => performCanonicalWrite(value)))
}

/**
 * Persists an envelope through the same verified write path as `setItem` and
 * reports its per-write result. Used by the retry entry point and tests; the
 * persist middleware itself goes through `canonicalStudioStorage.setItem`.
 */
export const persistCanonicalEnvelope = (
  value: StorageValue<unknown>,
): Promise<CanonicalWriteResult> => enqueueCanonicalWrite(value)

/**
 * Resolves once every canonical write queued so far has settled, with the
 * latest result. A `setState` enqueues its persist synchronously, so awaiting
 * this right after one observes exactly that write (#1327). A write enqueued
 * while we wait supersedes the one being observed, so the queue keeps draining
 * until no write arrived during a wait — restore verification must judge the
 * record as it finally lands, not as the restore's own write left it.
 */
export const whenCanonicalWriteSettles = async (): Promise<CanonicalWriteResult> => {
  let awaited = writeQueue
  for (;;) {
    const result = await awaited
    if (writeQueue === awaited) return result
    awaited = writeQueue
  }
}

/**
 * Re-attempts the newest in-memory envelope through the normal write path
 * (#1326).
 *
 * Encrypted workspaces retry through `encodeCanonicalRecord`, so a locked
 * session reports `locked` and no plaintext is ever written; the at-rest guard
 * already refuses plaintext records outright.
 */
export const retryCanonicalPersist = (): Promise<CanonicalWriteResult> => {
  if (latestEnvelope === null) {
    return Promise.resolve({
      ok: false,
      verified: false,
      error: 'nothing has been saved in this session yet',
    })
  }
  return enqueueCanonicalWrite(latestEnvelope)
}

/**
 * Reads back the envelope the last write landed in, wherever it landed.
 *
 * Restore verification (#1327) must check record CONTENT against the applied
 * snapshot: the canonical record while IndexedDB owns the corpus, the legacy
 * key while this session fell back to it. Anything unreadable returns null so
 * the caller fails closed instead of trusting a record it cannot decode.
 */
export const readCanonicalPersistedEnvelope = async (): Promise<StorageValue<unknown> | null> => {
  if (getCanonicalStorageStatus().mode === 'legacy-fallback') {
    try {
      const raw = readLegacyRaw()
      return raw === null ? null : parseLegacyEnvelope(raw)
    } catch (error) {
      log.warn('Failed to read the legacy studio envelope for verification', { error })
      return null
    }
  }
  return readCanonicalEnvelope()
}

/** Read and decode the canonical envelope (tests, diagnostics, migrations). */
export const readCanonicalEnvelope = async (): Promise<StorageValue<unknown> | null> => {
  try {
    const record = await readIndexedRawRecord()
    if (record === null) return null
    const outcome = await decodeCanonicalRecord(record)
    if (!outcome.ok) {
      log.warn('Failed to read the canonical envelope directly', {
        reason: outcome.failure,
      })
      return null
    }
    return outcome.value
  } catch (error) {
    log.warn('Failed to read the canonical envelope directly', { error })
    return null
  }
}

/**
 * Writes a PLAINTEXT canonical record and verifies the read-back.
 *
 * Used only by the disable-encryption migration, which must land the readable
 * copy before clearing the flag, and by the enable rollback, which must put the
 * readable corpus back when encryption could not be verified. It deliberately
 * ignores the session key; no other caller may use it.
 */
export const writeCanonicalPlaintextRecord = async (
  value: StorageValue<unknown>,
): Promise<void> => {
  await writeIndexedRawRecord(value, true)
  const readBack = await readIndexedRawRecord()
  if (!sameJson(readBack, value)) {
    throw new Error('IndexedDB read-back did not match the plaintext record')
  }
}

/**
 * Removes the canonical record without touching metadata (migration rollback).
 *
 * A removed record is not a backup: callers hold the value in memory and write
 * it back before reporting a failure to the user.
 */
export const deleteCanonicalRecord = async (): Promise<void> => {
  await deleteIndexedEnvelope()
}

/** Clears the write path's session state (adapter test reset). */
export const resetCanonicalWriteRoutingForTests = (): void => {
  preferLegacy = false
  latestEnvelope = null
  lockedWriteWarned = false
  unlockWriteWarned = false
  inFlightWrites = 0
  writeQueue = Promise.resolve(UNWRITTEN_RESULT)
  cachedRaw = null
  hasCachedEnvelope = false
}
