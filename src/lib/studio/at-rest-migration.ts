import type { StorageValue } from 'zustand/middleware'
import { STUDIO_STORAGE_KEY } from './hydration'
import {
  CANONICAL_MIGRATION_BACKUP_KEY,
  parseLegacyEnvelope,
  removeLegacyAfterVerifiedWrite,
} from './canonical-storage-legacy'
import { clearAllDrafts, listDraftKeys } from '@/lib/editor/draft-storage'
import { clearStoredRecoverySnapshot } from './recovery-helpers'
import { clearQuarantine } from './hydration-quarantine'

/** Reads the durable legacy copy when migration stopped before IndexedDB. */
export const readLegacyMigrationValue = (): StorageValue<unknown> | null => {
  if (typeof window === 'undefined') return null
  const raw =
    window.localStorage.getItem(CANONICAL_MIGRATION_BACKUP_KEY) ??
    window.localStorage.getItem(STUDIO_STORAGE_KEY)
  return raw === null ? null : parseLegacyEnvelope(raw)
}

/** Clears every known plaintext side surface and verifies each cleanup. */
export const clearPlaintextSideSurfaces = async (): Promise<void> => {
  // Keep the sync stack out of the settings bundle until a migration needs it.
  const sync = await import('@/lib/sync/doc')
  await sync.purgeSyncReplica()
  if (!removeLegacyAfterVerifiedWrite()) {
    throw new Error('a legacy plaintext library copy could not be removed')
  }
  if (!clearStoredRecoverySnapshot()) {
    throw new Error('the plaintext recovery snapshot could not be removed')
  }
  if (!clearQuarantine()) {
    throw new Error('the quarantined plaintext library could not be removed')
  }
  clearAllDrafts()
  if (listDraftKeys().length > 0) {
    throw new Error('one or more plaintext editor drafts could not be removed')
  }
}
