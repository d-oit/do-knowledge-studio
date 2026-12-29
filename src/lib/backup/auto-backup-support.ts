/**
 * Shared helpers for the auto-backup runner and its scheduled/manual callers
 * (#1506): staging ownership, folder identity, locked destination/settings
 * checks, and post-run settings advancement.
 */
import { logger } from '@/lib/logging/logger'
import {
  corpusSignature,
  loadAutoBackupSettings,
  rebaselineForDestination,
  type AutoBackupSettings,
} from '@/lib/studio/auto-backup'
import { compareDirectoryIdentity, type DirectoryHandle } from './auto-backup-store'
import type { AutoBackupCorpus, AutoBackupDeps, AutoBackupOutcome } from './auto-backup-runner'

/** Subsystem tag for auto-backup helper logs. */
const log = logger.child({ area: 'backup' })

/** Default unique staging token when the caller/deps do not inject one. */
export const defaultRunId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Best-effort removal that logs but never throws. */
export const removeBestEffort = async (
  deps: AutoBackupDeps,
  dir: DirectoryHandle,
  name: string,
): Promise<void> => {
  try {
    await deps.removeArchive(dir, name)
  } catch (error) {
    log.warn('Backup file could not be removed', { error, name })
  }
}

/**
 * Compares two directory handles. Returns true/false when identity is known,
 * null when it cannot be confirmed. Callers that gate writes must treat null
 * as "not the same folder" (fail closed).
 */
export const sameDirectory = async (
  current: DirectoryHandle,
  expected: DirectoryHandle,
  deps: Pick<AutoBackupDeps, 'isSameEntry'>,
): Promise<boolean | null> => {
  if (current === expected) return true
  if (deps.isSameEntry !== undefined) {
    try {
      return await deps.isSameEntry(current, expected)
    } catch (error) {
      log.warn('Directory identity comparison failed', { error })
      return null
    }
  }
  if (typeof current.isSameEntry === 'function') {
    try {
      return await current.isSameEntry(expected)
    } catch (error) {
      log.warn('Directory identity comparison failed', { error })
      return null
    }
  }
  return null
}

/**
 * Re-reads settings and re-baselines the destination inside the exclusive
 * section. The last-run handle is reloaded here so a queued run compares
 * against the state committed by the run that just released the lock.
 */
export const prepareAutoBackupSettings = async (
  handle: DirectoryHandle,
  loadSettings: () => AutoBackupSettings,
  loadPreviousHandle: () => Promise<DirectoryHandle | null>,
): Promise<AutoBackupSettings> => {
  const previousHandle = await loadPreviousHandle()
  const identityMatches = await compareDirectoryIdentity(handle, previousHandle)
  return rebaselineForDestination(
    loadSettings(),
    handle.name,
    null,
    identityMatches === null ? false : identityMatches,
  )
}

/** True when a successful run still targets the folder connected right now. */
export const isAutoBackupDestinationCurrent = async (
  successOutcome: AutoBackupOutcome,
  handle: DirectoryHandle,
  loadCurrentDirectory: () => Promise<DirectoryHandle | null>,
): Promise<boolean> => {
  const currentHandle = await loadCurrentDirectory()
  if (currentHandle === null) return false
  const stillSame = await compareDirectoryIdentity(currentHandle, handle)
  if (stillSame === false) return false
  if (stillSame === null && currentHandle.name !== successOutcome.destination) {
    return false
  }
  return true
}

/** Builds the advanced settings and timestamp recorded after a verified run. */
export const buildAdvancedAutoBackupSettings = (
  successOutcome: AutoBackupOutcome,
  corpus: AutoBackupCorpus,
): { now: Date; next: AutoBackupSettings } => {
  const now = new Date()
  const latest = loadAutoBackupSettings()
  return {
    now,
    next: {
      ...latest,
      lastRunAt: now.toISOString(),
      lastSignature: successOutcome.signature ?? corpusSignature(corpus),
      lastRunDestination: successOutcome.destination ?? null,
    },
  }
}
