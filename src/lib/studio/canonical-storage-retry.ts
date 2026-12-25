/**
 * Retry orchestration for transient canonical IndexedDB open failures (#1454).
 *
 * When `openCanonicalDatabase()` hits a transient error (blocked upgrade,
 * browser hiccup), the low-level module now clears the rejected attempt so a
 * fresh open can succeed. This module exposes the user-facing retry: it
 * re-reads and validates the canonical envelope, and only when the read
 * verifies does it clear the hydration refusal and rehydrate the store.
 *
 * The ordering guarantee mirrors the at-rest unlock path
 * (`at-rest-workspace.ts`): the refusal latch is released ONLY after a
 * verified rehydrate, so the store never holds seed data with writes unblocked.
 *
 * Kept separate from `canonical-storage.ts` to avoid a circular import:
 * `store.ts` imports `canonical-storage.ts`, so the retry orchestration that
 * needs `useStudioStore` lives here instead.
 */
import { useStudioStore } from './store'
import { readIndexedRawRecord } from './canonical-storage-idb'
import { decodeCanonicalRecord } from './canonical-storage-at-rest'
import { readMetadata } from './canonical-storage-meta'
import {
  clearHydrationRefusalForVerifiedRecovery,
  getHydrationRefusal,
} from './hydration-guard'
import { countPersistedEntities } from './hydration'
import { setStatus } from './canonical-storage-status'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for canonical-storage-retry logs. */
const log = logger.child({ area: 'store' })

/** Outcome of a canonical storage retry attempt (#1454). */
export interface CanonicalStorageRetryResult {
  ok: boolean
  error: string | null
}

/**
 * Retries opening the canonical IndexedDB store after a transient failure.
 *
 * With the generation-tracked attempt fix in `canonical-storage-idb.ts`, a
 * rejected open promise is no longer cached — this call starts a fresh open.
 * The retry only clears the hydration refusal after the envelope is read,
 * decoded, and rehydrated into the store with a matching entity count.
 *
 * Returns `{ ok: false, error }` when the open still fails, the record is
 * corrupt, or the rehydrated corpus does not match the stored envelope. The
 * refusal latch stays in place on every failure path.
 */
export const retryCanonicalStorageOpen =
  async (): Promise<CanonicalStorageRetryResult> => {
    const refusal = getHydrationRefusal()
    if (refusal === null) {
      return { ok: false, error: 'No hydration refusal is active; nothing to retry.' }
    }

    // An encrypted workspace that is locked cannot be retried here — the
    // unlock flow owns that path. This retry is for plaintext workspaces
    // and unlocked encrypted workspaces only.
    let record: unknown = null
    try {
      record = await readIndexedRawRecord()
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'IndexedDB open failed'
      log.warn('Canonical storage retry: open still failing', { error })
      return { ok: false, error: message }
    }

    // Verify the record decodes before touching the refusal latch. A corrupt
    // record must remain refused — retrying open does not fix corrupt data.
    if (record !== null) {
      const outcome = await decodeCanonicalRecord(record)
      if (!outcome.ok) {
        log.warn('Canonical storage retry: record failed decode', {
          reason: outcome.message,
        })
        return { ok: false, error: outcome.message }
      }

      const expectedEntities = countPersistedEntities(outcome.value)
      try {
        await useStudioStore.persist.rehydrate()
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Rehydration failed'
        log.warn('Canonical storage retry: rehydrate failed', { error })
        return { ok: false, error: message }
      }

      const actualEntities = useStudioStore.getState().entities.length
      if (actualEntities !== expectedEntities) {
        log.error('Canonical storage retry: entity count mismatch after rehydrate', {
          expected: expectedEntities,
          actual: actualEntities,
        })
        return {
          ok: false,
          error:
            'The library was read but could not be fully loaded. ' +
            'Reload the page and contact support if this persists.',
        }
      }

      // Verified: the stored corpus is readable and now hydrated. Release
      // the refusal latch so writes resume.
      clearHydrationRefusalForVerifiedRecovery()
      setStatus('indexeddb')
      return { ok: true, error: null }
    }

    // No record exists. This is only retryable when no metadata says an
    // established workspace should exist — otherwise the record was expected
    // but is missing, which is a different (data-loss) problem.
    const metadata = readMetadata()
    if (metadata !== null) {
      return {
        ok: false,
        error:
          'The canonical record is missing but workspace metadata exists. ' +
          'Do not edit; export a diagnostic and contact support.',
      }
    }

    // Genuinely empty workspace (first run). Rehydrate to clear the refusal.
    try {
      await useStudioStore.persist.rehydrate()
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Rehydration failed'
      return { ok: false, error: message }
    }
    clearHydrationRefusalForVerifiedRecovery()
    setStatus('indexeddb')
    return { ok: true, error: null }
  }
