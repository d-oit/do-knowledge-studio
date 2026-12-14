/**
 * Workspace encryption setup, disable, and lock lifecycle (ADR 048).
 *
 * Unlock reconciliation lives in `at-rest-unlock.ts`; storage adapters only
 * know how to read and write one record in whichever mode the session is in.
 * Setup and disable decisions — what to verify, in which order, and what to do
 * when a step fails — live here.
 *
 * The rules the sequence enforces:
 *
 * - **Verify before deleting plaintext.** The encrypted record is written, read
 *   back and decrypted before the legacy plaintext key is removed (the adapter
 *   does that as part of the write) and before the enable flag is set.
 * - **Never half-encrypted.** Revision history moves in one atomic transaction
 *   after each ciphertext was verified in memory; on any failure the originals
 *   are restored from memory.
 * - **Interrupted setup is recoverable.** The corpus salt lives in the envelope
 *   header, so a setup interrupted before the flag was written can be finished
 *   by entering the same passphrase again (see {@link enableWorkspaceEncryption}).
 * - **Secrets stay in memory.** The passphrase is a parameter; it is never
 *   stored, logged, or placed in a URL.
 */
import type { StorageValue } from 'zustand/middleware'
import type { WorkspaceEncryptionResult } from './at-rest-unlock'
import { useStudioStore } from './store'
import { clearWorkspaceFromMemory } from './at-rest-memory'
import { clearAnnouncement } from '@/lib/a11y/announcer'
import { CURRENT_SCHEMA_VERSION, STUDIO_STORAGE_KEY, countPersistedEntities, partializePersistedState } from './hydration'
import {
  canonicalStudioStorage,
  readCanonicalEnvelope,
  writeCanonicalPlaintextRecord,
} from './canonical-storage'
import { readIndexedRawRecord } from './canonical-storage-idb'
import {
  atRestEnvelopeSalt,
  createAtRestSalt,
  decryptAtRestWithKey,
  deriveAtRestKey,
  isAtRestEnvelope,
} from './at-rest-crypto'
import {
  beginAtRestMigration,
  clearAtRestSalt,
  endAtRestMigration,
  getAtRestSessionKey,
  installAtRestSessionKey,
  isAtRestEncryptionFlagSet,
  isAtRestMigrationActive,
  lockAtRestSession,
  setAtRestEncryptionEnabled,
  setAtRestUnlockInFlight,
  withAtRestMigrationLock,
  writeAtRestSalt,
} from './at-rest-session'
import { asStorageValue, corpusFingerprint, sameJson } from './canonical-storage-at-rest'
import { clearHydrationRefusalForVerifiedRecovery } from './hydration-guard'
import { decryptStoredRevisions, encryptStoredRevisions } from './at-rest-revisions'
import { clearPlaintextSideSurfaces, readLegacyMigrationValue } from './at-rest-migration'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for lifecycle logs. */
const log = logger.child({ area: 'store' })

/** Minimum passphrase length accepted when enabling encryption. */
export const MIN_PASSPHRASE_LENGTH = 16

/**
 * Last workspace-encryption outcome message, kept outside React state.
 *
 * Starting a migration flips the session to `transitioning`, which unmounts
 * the whole workspace (including the settings panel) behind the lock gate;
 * a fresh panel mounts when the flow settles. Without this memory a failed
 * enable would return to a pristine form with no alert — the exact silent
 * failure this feature exists to prevent. The panel seeds its error state
 * from here on mount; a new attempt or a success clears it.
 */
let lastWorkspaceEncryptionError: string | null = null

/** Reads the remembered outcome for a freshly mounted panel. */
export const getLastWorkspaceEncryptionError = (): string | null =>
  lastWorkspaceEncryptionError

/** Remembers (or clears) the outcome a fresh panel should display. */
export const setLastWorkspaceEncryptionError = (error: string | null): void => {
  lastWorkspaceEncryptionError = error
}


/** Builds the persisted envelope from live store state. */
const currentPersistedValue = (): StorageValue<unknown> => ({
  state: partializePersistedState(useStudioStore.getState()),
  version: CURRENT_SCHEMA_VERSION,
})

/** Writes the public salt and the enable flag, both verified. */
const persistSessionSettings = (salt: Uint8Array): boolean => {
  if (!writeAtRestSalt(salt)) return false
  if (!setAtRestEncryptionEnabled(true)) {
    clearAtRestSalt()
    return false
  }
  return true
}

interface EnableAttempt {
  result: WorkspaceEncryptionResult
  keepMarker: boolean
}

/**
 * Finishes a setup that was interrupted after the encrypted record landed but
 * before the flag was written: the envelope's own header carries the salt.
 */
const finishInterruptedSetup = async (
  record: unknown,
  passphrase: string,
): Promise<WorkspaceEncryptionResult | null> => {
  if (!isAtRestEnvelope(record)) return null
  const salt = atRestEnvelopeSalt(record)
  if (salt === null) {
    return { ok: false, error: 'The stored encrypted library has an unreadable header.' }
  }
  const key = await deriveAtRestKey(passphrase, salt)
  const outcome = await decryptAtRestWithKey(record, key)
  if (!outcome.ok) {
    return {
      ok: false,
      error:
        'A previously encrypted library is stored on this device and that passphrase ' +
        'does not open it. Re-enter the passphrase used to start encryption.',
    }
  }

  try {
    setAtRestUnlockInFlight(true)
    installAtRestSessionKey(key, salt)
    const revisions = await encryptStoredRevisions()
    if (!revisions.ok) throw new Error(revisions.error)
    await clearPlaintextSideSurfaces()
    if (!persistSessionSettings(salt)) {
      throw new Error('the browser refused to store the encryption settings')
    }
    const expectedEntities = countPersistedEntities(outcome.value)
    // Same suppression window as the unlock path: between key install and
    // verified rehydration the live store may still hold stale state.
    await useStudioStore.persist.rehydrate()
    if (useStudioStore.getState().entities.length !== expectedEntities) {
      throw new Error('the encrypted library could not be reloaded; reload and retry the passphrase')
    }
    clearHydrationRefusalForVerifiedRecovery()
    return { ok: true }
  } catch (error) {
    lockAtRestSession()
    return {
      ok: false,
      error:
        error instanceof Error
          ? `The encrypted library is not ready: ${error.message}`
          : 'The encrypted library is not ready. Retry with the same passphrase.',
    }
  } finally {
    setAtRestUnlockInFlight(false)
  }
}

/**
 * Encrypts the whole local workspace with `passphrase`.
 *
 * `confirmation` must match; the UI requires it, and this check is the last
 * line of defence against a typo becoming an unreadable library.
 */
export const enableWorkspaceEncryption = async (
  passphrase: string,
  confirmation: string,
): Promise<WorkspaceEncryptionResult> => {
  if (isAtRestEncryptionFlagSet()) {
    return { ok: false, error: 'This workspace is already encrypted. Lock or disable it instead.' }
  }
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return {
      ok: false,
      error: `Use at least ${MIN_PASSPHRASE_LENGTH} characters for the passphrase.`,
    }
  }
  if (passphrase !== confirmation) {
    return { ok: false, error: 'The two passphrases do not match.' }
  }

  // A new attempt clears the remembered outcome a remounted panel would show.
  setLastWorkspaceEncryptionError(null)
  try {
    return await withAtRestMigrationLock(async () => {
      if (isAtRestEncryptionFlagSet()) {
        return {
          ok: false,
          error: 'This workspace is already encrypted. Unlock it instead.',
        }
      }
      if (!beginAtRestMigration()) {
        return { ok: false, error: 'The encryption migration could not be started safely.' }
      }
      let attempt: EnableAttempt
      try {
        attempt = await enableWorkspaceEncryptionUnderLock(passphrase)
      } catch (error) {
        attempt = {
          result: {
            ok: false,
            error: error instanceof Error ? error.message : 'Encryption could not be completed.',
          },
          keepMarker: true,
        }
      }
      // Remember the failure BEFORE the marker write flips the session back:
      // ending the migration unmounts the settings panel behind the lock
      // gate, and the remount seeds its alert from this memory.
      if (!attempt.result.ok) setLastWorkspaceEncryptionError(attempt.result.error)
      const markerFinalized = endAtRestMigration(!attempt.keepMarker)
      if (!attempt.keepMarker && !markerFinalized) {
        return {
          ok: false,
          error: 'Encryption finished, but its migration marker could not be cleared. Retry unlock.',
        }
      }
      return attempt.result
    })
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'This browser cannot safely coordinate encryption across tabs.',
    }
  }
}

const enableWorkspaceEncryptionUnderLock = async (
  passphrase: string,
): Promise<EnableAttempt> => {
  let existing: unknown = null
  try {
    existing = await readIndexedRawRecord()
  } catch (error) {
    // An unreadable canonical record may be the only copy of the corpus;
    // encrypting on top of an assumed-empty workspace could destroy it.
    return {
      result: {
        ok: false,
        error:
          'The stored library could not be read, so encryption was not enabled. ' +
          (error instanceof Error ? error.message : 'Check storage and retry.'),
      },
      keepMarker: false,
    }
  }
  const resumed = await finishInterruptedSetup(existing, passphrase)
  if (resumed !== null) return { result: resumed, keepMarker: !resumed.ok }

  if (!useStudioStore.persist.hasHydrated()) {
    return {
      result: { ok: false, error: 'The library is still loading. Try again in a moment.' },
      keepMarker: false,
    }
  }

  const legacyValue = existing === null ? readLegacyMigrationValue() : null
  const storedValue = existing === null ? legacyValue : asStorageValue(existing)
  if (existing !== null && storedValue === null) {
    return {
      result: {
        ok: false,
        error: 'The stored library has an unreadable shape. Nothing was changed.',
      },
      keepMarker: false,
    }
  }

  const value = storedValue ?? currentPersistedValue()
  const fingerprintBefore = await corpusFingerprint(value)
  const salt = createAtRestSalt()
  const key = await deriveAtRestKey(passphrase, salt)
  installAtRestSessionKey(key, salt)

  try {
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, value)
    const written = await readIndexedRawRecord()
    if (!isAtRestEnvelope(written)) {
      throw new Error('the encrypted library could not be stored (the browser may be out of space)')
    }
    const writtenOutcome = await decryptAtRestWithKey(written, key)
    if (!writtenOutcome.ok) throw new Error('the stored encrypted library could not be decrypted')
    if (!sameJson(writtenOutcome.value, value)) {
      throw new Error('the encrypted library does not match the workspace')
    }
    if ((await corpusFingerprint(writtenOutcome.value)) !== fingerprintBefore) {
      throw new Error('the corpus fingerprint changed while encrypting')
    }

    const revisions = await encryptStoredRevisions()
    if (!revisions.ok) throw new Error(revisions.error)
    if (!persistSessionSettings(salt)) {
      throw new Error('the browser refused to store the encryption settings')
    }
    await clearPlaintextSideSurfaces()
    // A snapshot written before the flag was set still holds corpus text in
    // the clear; the cache module also refuses to read or write one from now on.
    await import('@/lib/search/semantic-cache')
      .then((module) => module.clearSemanticCache())
      .catch((error: unknown) =>
        log.warn('The plaintext semantic cache could not be cleared on enable', { error }),
      )
    return { result: { ok: true }, keepMarker: false }
  } catch (error) {
    log.error('Enabling workspace encryption failed; rolling back', { error })
    let rollbackSucceeded = false
    if (setAtRestEncryptionEnabled(false)) {
      try {
        await writeCanonicalPlaintextRecord(value)
        const restored = await decryptStoredRevisions()
        rollbackSucceeded = restored.ok
        if (!restored.ok) {
          log.error('Revision history could not be restored', { error: restored.error })
        }
      } catch (rollbackError) {
        log.error('The plaintext library could not be restored after a failed migration', {
          error: rollbackError,
        })
      }
    }
    if (rollbackSucceeded) clearAtRestSalt()
    lockAtRestSession()
    const detail = error instanceof Error ? error.message : 'unknown storage failure'
    return {
      result: {
        ok: false,
        error: rollbackSucceeded
          ? `Encryption was not enabled: ${detail}. The canonical library was restored.`
          : `Encryption could not be completed or rolled back: ${detail}. The workspace remains locked; retry with the same passphrase.`,
      },
      keepMarker: !rollbackSucceeded,
    }
  }
}

/**
 * Turns encryption off, writing the readable corpus first.
 *
 * Refuses if the workspace is locked or if any revision cannot be decrypted; in
 * both cases nothing is written and the workspace stays encrypted.
 */
export const disableWorkspaceEncryption = async (): Promise<WorkspaceEncryptionResult> => {
  if (isAtRestMigrationActive()) {
    return { ok: false, error: 'Finish the encryption migration before turning encryption off.' }
  }
  if (!isAtRestEncryptionFlagSet()) {
    return { ok: false, error: 'This workspace is not encrypted.' }
  }
  if (getAtRestSessionKey() === null) {
    return { ok: false, error: 'Unlock the workspace before turning encryption off.' }
  }

  const value = await readCanonicalEnvelope()
  if (value === null) {
    return {
      ok: false,
      error: 'The encrypted library could not be read, so encryption was left on.',
    }
  }

  // Set when verified revisions could not be re-encrypted after a failed
  // disable: the flag stays on and the corpus is ciphertext, but some
  // revision history sits in plaintext in IndexedDB until a repair.
  let revisionExposure: string | null = null
  try {
    // Verify every revision decrypts BEFORE any plaintext write: a failed
    // disable must never leave readable corpus bytes flagged as encrypted.
    const revisions = await decryptStoredRevisions()
    if (!revisions.ok) throw new Error(revisions.error)
    await writeCanonicalPlaintextRecord(value)
  } catch (error) {
    log.error('Disabling workspace encryption failed', { error })
    try {
      await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, value)
      // The verified revisions were already decrypted; re-encrypt them so a
      // failed disable leaves an entirely encrypted workspace behind.
      const reencrypted = await encryptStoredRevisions()
      if (!reencrypted.ok) {
        log.error('Revision history could not be re-encrypted after a failed disable', {
          error: reencrypted.error,
        })
        revisionExposure =
          'Encryption stays on, but some revision history could not be re-encrypted. ' +
          'Unlock again to repair it before disabling.'
        setLastWorkspaceEncryptionError(revisionExposure)
      }
    } catch (restoreError) {
      log.error('The encrypted library could not be rewritten after a failed disable', {
        error: restoreError,
      })
    }
    return {
      ok: false,
      error:
        revisionExposure ??
        (error instanceof Error ? error.message : 'Encryption was left on.'),
    }
  }

  if (!setAtRestEncryptionEnabled(false)) {
    log.error('The at-rest flag could not be removed; restoring the encrypted corpus')
    try {
      await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, value)
      const reencrypted = await encryptStoredRevisions()
      if (!reencrypted.ok) {
        log.error('Revision history could not be restored after a failed disable', {
          error: reencrypted.error,
        })
        revisionExposure =
          'Encryption stays on, but some revision history could not be re-encrypted. ' +
          'Unlock again to repair it before disabling.'
        setLastWorkspaceEncryptionError(revisionExposure)
      }
    } catch (restoreError) {
      log.error('The encrypted library could not be restored after a failed disable', {
        error: restoreError,
      })
    }
    lockAtRestSession()
    return {
      ok: false,
      error: revisionExposure ?? 'The browser refused to store the encryption settings.',
    }
  }

  clearAtRestSalt()
  lockAtRestSession()
  return { ok: true }
}


/** Locks the workspace, clears live corpus state, and drops derived caches. */
export const lockWorkspace = (): void => {
  if (!isAtRestEncryptionFlagSet() || isAtRestMigrationActive()) return
  lockAtRestSession()
  clearWorkspaceFromMemory()
  // The root-layout live region keeps the last announcement, which can name
  // entities; locking must end that disclosure along with the rendered corpus.
  clearAnnouncement()
  // Keep the optional vector store out of the settings bundle until needed.
  void import('@/lib/search/vector-store')
    .then((module) => module.resetSemanticCache())
    .catch((error: unknown) => log.warn('Derived semantic caches could not be cleared on lock', { error }))
}
export { unlockWorkspace } from './at-rest-unlock'
export type { WorkspaceEncryptionResult } from './at-rest-unlock'
