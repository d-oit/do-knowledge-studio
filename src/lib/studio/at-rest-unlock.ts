/**
 * Unlock path for the encrypted workspace (ADR 048).
 *
 * A previously enabled workspace can contain plaintext revision records from
 * older builds. Validate and migrate those records before hydration makes the
 * corpus available to the UI.
 */
import { useStudioStore } from './store'
import { readAllRevisionRecords, readIndexedRawRecord } from './canonical-storage-idb'
import { countPersistedEntities } from './hydration'
import {
  atRestEnvelopeSalt,
  decryptAtRestWithKey,
  deriveAtRestKey,
  isAtRestEnvelope,
} from './at-rest-crypto'
import {
  beginAtRestMigration,
  endAtRestMigration,
  installAtRestSessionKey,
  isAtRestEncryptionFlagSet,
  isAtRestMigrationActive,
  lockAtRestSession,
  readAtRestSalt,
  setAtRestUnlockInFlight,
  withAtRestMigrationLock,
} from './at-rest-session'
import { clearPlaintextSideSurfaces } from './at-rest-migration'
import { encryptStoredRevisions } from './at-rest-revisions'
import { isEncryptedRevisionRecord } from './revision-storage'
import { clearWorkspaceFromMemory } from './at-rest-memory'
import { setStatus } from './canonical-storage-status'

/** Outcome of an enable/disable/unlock attempt. */
export type WorkspaceEncryptionResult = { ok: true } | { ok: false; error: string }

/** Unlocks the encrypted workspace and rehydrates only after verification. */
const unlockWorkspaceCore = async (
  passphrase: string,
  finishMigration: boolean,
  migrationLockHeld = false,
): Promise<WorkspaceEncryptionResult> => {
  let record: unknown = null
  try {
    record = await readIndexedRawRecord()
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'The encrypted library could not be read.',
    }
  }

  const storedSalt = readAtRestSalt()
  const salt = storedSalt ?? (isAtRestEnvelope(record) ? atRestEnvelopeSalt(record) : null)
  if (salt === null) {
    return { ok: false, error: 'The encryption settings for this workspace are missing.' }
  }
  if (record !== null && !isAtRestEnvelope(record)) {
    return {
      ok: false,
      error:
        'The stored library is not encrypted, but encryption is enabled for this ' +
        'workspace. Nothing was changed.',
    }
  }

  const key = await deriveAtRestKey(passphrase, salt)
  let decryptedValue: unknown = null
  if (record !== null) {
    const outcome = await decryptAtRestWithKey(record, key)
    if (!outcome.ok) {
      return {
        ok: false,
        error: 'That passphrase does not open this workspace. Nothing was changed.',
      }
    }
    decryptedValue = outcome.value
  }

  const finishUnlock = async (migrateRevisions: boolean): Promise<WorkspaceEncryptionResult> => {
    setAtRestUnlockInFlight(true)
    try {
      installAtRestSessionKey(key, salt)
      if (migrateRevisions) {
        const revisions = await encryptStoredRevisions()
        if (!revisions.ok) throw new Error(revisions.error)
        await clearPlaintextSideSurfaces()
      }
      // The live store still holds the locked (empty) workspace; suppress
      // canonical writes until rehydration has actually loaded the corpus.
      await useStudioStore.persist.rehydrate()
      if (
        record !== null &&
        countPersistedEntities(decryptedValue) !== useStudioStore.getState().entities.length
      ) {
        throw new Error('the encrypted library could not be reloaded; reload and retry the passphrase')
      }
      return { ok: true }
    } catch (error) {
      lockAtRestSession()
      clearWorkspaceFromMemory()
      // The refusal reason above ("still being reloaded") is stale once the
      // unlock has failed and re-locked; report the true state instead.
      setStatus('locked', 'the encrypted workspace is locked')
      return {
        ok: false,
        error:
          error instanceof Error
            ? `The workspace is still locked because cleanup failed: ${error.message}`
            : 'The workspace is still locked because cleanup failed.',
      }
    } finally {
      setAtRestUnlockInFlight(false)
    }
  }

  if (finishMigration) return finishUnlock(true)

  let hasPlaintextRevisions: boolean
  try {
    const revisions = await readAllRevisionRecords()
    hasPlaintextRevisions = revisions.some((revision) => !isEncryptedRevisionRecord(revision))
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Revision history could not be checked; the workspace stays locked: ${error.message}`
          : 'Revision history could not be checked; the workspace stays locked.',
    }
  }
  if (!hasPlaintextRevisions) return finishUnlock(false)

  const repairLegacyRevisions = async (): Promise<WorkspaceEncryptionResult> => {
    if (!beginAtRestMigration()) {
      return { ok: false, error: 'The revision migration could not be started safely.' }
    }
    try {
      if (!isAtRestEncryptionFlagSet()) {
        endAtRestMigration(true)
        return { ok: false, error: 'Encryption settings changed while unlocking. Retry.' }
      }
      const latestRecord = await readIndexedRawRecord()
      if (record !== null && latestRecord === null) {
        throw new Error('the encrypted library changed while unlock was waiting')
      }
      if (latestRecord !== null) {
        if (!isAtRestEnvelope(latestRecord)) {
          throw new Error('the stored library is no longer encrypted')
        }
        const latestOutcome = await decryptAtRestWithKey(latestRecord, key)
        if (!latestOutcome.ok) {
          throw new Error('the encrypted library changed while unlock was waiting')
        }
      }

      const result = await finishUnlock(true)
      const markerCleared = endAtRestMigration(result.ok)
      if (result.ok && !markerCleared) {
        lockAtRestSession()
        clearWorkspaceFromMemory()
        return {
          ok: false,
          error: 'Revision cleanup finished, but its migration marker could not be cleared. Retry unlock.',
        }
      }
      return result
    } catch (error) {
      lockAtRestSession()
      clearWorkspaceFromMemory()
      endAtRestMigration(false)
      return {
        ok: false,
        error:
          error instanceof Error
            ? `The workspace is still locked because revision cleanup failed: ${error.message}`
            : 'The workspace is still locked because revision cleanup failed.',
      }
    }
  }

  try {
    return migrationLockHeld
      ? await repairLegacyRevisions()
      : await withAtRestMigrationLock(repairLegacyRevisions)
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'The revision migration could not be safely coordinated.',
    }
  }
}

/** Unlocks the encrypted workspace, finishing interrupted cleanup first. */
export const unlockWorkspace = async (passphrase: string): Promise<WorkspaceEncryptionResult> => {
  if (!isAtRestEncryptionFlagSet()) {
    return { ok: false, error: 'This workspace is not encrypted.' }
  }
  if (passphrase.length === 0) return { ok: false, error: 'Enter your passphrase.' }
  if (!isAtRestMigrationActive()) return unlockWorkspaceCore(passphrase, false)

  try {
    return await withAtRestMigrationLock(async () => {
      if (!isAtRestMigrationActive()) return unlockWorkspaceCore(passphrase, false, true)
      if (!beginAtRestMigration()) {
        return { ok: false, error: 'The encryption migration could not be resumed safely.' }
      }
      let result: WorkspaceEncryptionResult
      try {
        result = await unlockWorkspaceCore(passphrase, true, true)
      } catch (error) {
        result = {
          ok: false,
          error: error instanceof Error ? error.message : 'The encrypted library could not be opened.',
        }
      }
      const markerCleared = endAtRestMigration(result.ok)
      if (result.ok && !markerCleared) {
        lockAtRestSession()
        clearWorkspaceFromMemory()
        return {
          ok: false,
          error: 'The library is open, but the migration marker could not be cleared. Retry unlock.',
        }
      }
      return result
    })
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : 'The encryption migration could not be resumed.',
    }
  }
}
