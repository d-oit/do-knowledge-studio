/**
 * Auto-backup runner (ADR 059 §4–5, §7).
 *
 * Orchestrates one scheduled backup: due + corpus-changed gates, verified
 * `.dksb` build, single-file write into the chosen directory, rotation, and
 * settings advance. Dependencies are injected so the whole flow is testable
 * without a real File System Access directory.
 */
import { buildBackupArchive, verifyBackupArchive } from '@/lib/backup/archive'
import type { BackupSource } from '@/lib/backup/archive-format'
import { logger } from '@/lib/logging/logger'
import packageJson from '../../../package.json'
import {
  backupFileName,
  corpusSignature,
  isBackupDue,
  isManagedArchiveName,
  reserveArchiveName,
  rotationVictims,
  type AutoBackupSettings,
} from '@/lib/studio/auto-backup'
import {
  queryBackupPermission,
  type DirectoryHandle,
} from './auto-backup-store'

/** Subsystem tag for auto-backup logs. */
const log = logger.child({ area: 'backup' })

/**
 * Staging filename for a managed archive name (#1455 PR 4). Starts with '.'
 * and carries a `.tmp` suffix so `isManagedArchiveName` never matches it —
 * rotation and `reserveArchiveName` never see staging files, and a crash
 * mid-attempt leaves an obvious orphan rather than a corrupt managed archive.
 */
export const stagingFileName = (fileName: string): string => `.dks-staging-${fileName}.tmp`

/** Corpus snapshot the runner needs: the archive builder's source minus appVersion. */
export type AutoBackupCorpus = Omit<BackupSource, 'appVersion'>

/** Injectable side effects; defaults do the real thing. */
export interface AutoBackupDeps {
  now: () => Date
  /** True when a run is scheduled (cadence + interval). */
  isDue: (settings: AutoBackupSettings, nowMs: number) => boolean
  buildArchive: (corpus: AutoBackupCorpus) => Promise<string>
  /** Lists archive filenames in the directory, newest first. */
  listArchives: (dir: DirectoryHandle) => Promise<string[]>
  /** Writes one archive under `name`. */
  writeArchive: (dir: DirectoryHandle, name: string, raw: string) => Promise<void>
  /** Reads one archive's raw content back for post-write verification (#1455). */
  readArchive: (dir: DirectoryHandle, name: string) => Promise<string>
  /**
   * Verifies a raw archive string parses and passes all integrity checks.
   * Defaults to `verifyBackupArchive` (#1455).
   */
  verifyArchive: (raw: string) => Promise<{ ok: boolean; errors?: string[] }>
  /** Deletes one archive by name. */
  removeArchive: (dir: DirectoryHandle, name: string) => Promise<void>
  /**
   * Compares two directory handles for identity via the FSA `isSameEntry()`
   * (#1455). Optional: when absent, identity cannot be confirmed and the
   * runner must not suppress a backup on a name match alone.
   */
  isSameEntry?: (a: DirectoryHandle, b: DirectoryHandle) => Promise<boolean>
}

/** Why a run skipped writing. */
export type AutoBackupSkipReason =
  | 'off'
  | 'not-due'
  | 'no-directory'
  | 'no-permission'
  | 'unchanged'
  | 'empty-corpus'
  | 'not-ready'
  | 'verification-failed'
  | 'plaintext-not-approved'

/** Outcome of one runner invocation; drives toasts and panel status. */
export interface AutoBackupOutcome {
  ran: boolean
  reason?: AutoBackupSkipReason
  fileName?: string
  /** Versioned corpus signature computed once for this invocation (issue #1330). */
  signature?: string
  /** Folder name the run targeted, for destination-aware settings updates (issue #1331). */
  destination?: string
  /** True when the write succeeded but rotation cleanup failed (issue #1329). */
  cleanupFailed?: boolean
  /** True when the write landed but read-back verification failed (#1455). */
  verificationFailed?: boolean
}

/** Options for one runner invocation. */
export interface AutoBackupOptions {
  /** Manual runs bypass the schedule gates; folder and corpus gates stay. */
  ignoreSchedule?: boolean
  /** Explicit runs write even when the stored signature matches (issue #1331). */
  ignoreUnchanged?: boolean
  /**
   * Workspace readiness (hydration, refusal, lock), re-checked immediately
   * before the write/rotation phase so a mid-run lock or refusal never
   * publishes an archive (issue #1328).
   */
  isReady?: () => boolean
  /**
   * Handle the last successful run wrote into, for identity comparison
   * (#1455). `undefined` means the caller did not check (legacy name-based
   * comparison applies); `null` means the caller checked and none was
   * recorded — identity is unknown, so the backup must not be suppressed.
   */
  previousHandle?: DirectoryHandle | null
  /**
   * When true, the run requires explicit user acknowledgment that archives
   * are plaintext (#1455 PR 5). Set by the caller when the workspace uses
   * at-rest encryption — folder archives are NOT encrypted even when the
   * corpus is. The run skips with 'plaintext-not-approved' until the user
   * acknowledges in settings.
   */
  requirePlaintextAck?: boolean
}

/** Default File System Access side effects. */
export const defaultAutoBackupDeps = (): AutoBackupDeps => ({
  now: () => new Date(),
  isDue: isBackupDue,
  buildArchive: (corpus) =>
    buildBackupArchive(
      { ...corpus, appVersion: packageJson.version },
      undefined,
    ),
  listArchives: async (handle) => {
    const names: string[] = []
    for await (const [name] of handle.entries()) {
      names.push(name)
    }
    return names
      .filter(isManagedArchiveName)
      .sort()
      .reverse()
  },
  writeArchive: async (handle, name, raw) => {
    const file = await handle.getFileHandle(name, { create: true })
    const writable = await file.createWritable()
    await writable.write(new Blob([raw], { type: 'application/json' }))
    await writable.close()
  },
  readArchive: async (handle, name) => {
    const file = await handle.getFileHandle(name)
    const blob = await file.getFile()
    return blob.text()
  },
  verifyArchive: async (raw) => {
    const result = await verifyBackupArchive(raw)
    return result.ok
      ? { ok: true }
      : { ok: false, errors: 'errors' in result ? result.errors : ['verification failed'] }
  },
  removeArchive: async (handle, name) => {
    await handle.removeEntry(name)
  },
  isSameEntry: async (a, b) => {
    // Handles without isSameEntry() cannot confirm identity; returning false
    // means "treat as different" — the conservative choice (#1455).
    if (typeof a.isSameEntry !== 'function') return false
    return a.isSameEntry(b)
  },
})

/**
 * Deletes the rotation victims (input newest first). Deletion failures are
 * logged and reported — never fatal: an unremovable old archive must not stop
 * the new backup from existing, but the UI must say the cleanup failed
 * (issue #1329).
 */
const rotate = async (
  deps: AutoBackupDeps,
  dir: DirectoryHandle,
  names: string[],
  keepLast: number,
  protectedNames: readonly string[],
): Promise<boolean> => {
  const victims = rotationVictims(names, keepLast, protectedNames)
  let cleanupFailed = false
  for (const name of victims) {
    try {
      await deps.removeArchive(dir, name)
    } catch (error) {
      cleanupFailed = true
      log.warn('Old auto-backup archive could not be removed', { error, name })
    }
  }
  return cleanupFailed
}

/**
 * Runs one scheduled backup against `dir`. Never throws: every gate returns a
 * structured outcome, and write failures are logged with `ran: false` so the
 * caller can toast without advancing `lastRunAt` (ADR 059 §7).
 */
export const runAutoBackup = async (
  settings: AutoBackupSettings,
  corpus: AutoBackupCorpus,
  dir: DirectoryHandle | null,
  deps: AutoBackupDeps,
  options: AutoBackupOptions = {},
): Promise<AutoBackupOutcome> => {
  const nowDate = deps.now()
  if (!options.ignoreSchedule) {
    if (settings.cadence === 'off') return { ran: false, reason: 'off' }
    if (!deps.isDue(settings, nowDate.getTime())) return { ran: false, reason: 'not-due' }
  }
  if (dir === null) return { ran: false, reason: 'no-directory' }
  if ((await queryBackupPermission(dir)) !== 'granted') {
    return { ran: false, reason: 'no-permission' }
  }
  // Plaintext acknowledgment gate (#1455 PR 5): when the workspace uses
  // at-rest encryption, folder archives are NOT encrypted. The user must
  // explicitly acknowledge this before any write — scheduled or manual.
  if (options.requirePlaintextAck === true && settings.plaintextAcknowledged !== true) {
    return { ran: false, reason: 'plaintext-not-approved' }
  }
  // Computed once, only when a run is due; the outcome carries it so the
  // caller advances settings without recomputing (issue #1330).
  const signature = corpusSignature(corpus)
  const destination = dir.name
  // Destination identity (#1455): a name match alone must never suppress a
  // backup — two distinct directories can share a display name. When the
  // caller provides a previous handle, identity is confirmed via
  // `isSameEntry()`; when identity cannot be determined, the conservative
  // choice is to run the backup. Only a legacy caller that provides no
  // `previousHandle` at all falls back to name comparison.
  const destinationMatches = await (async (): Promise<boolean> => {
    if (options.previousHandle === undefined) {
      return settings.lastRunDestination === destination
    }
    if (options.previousHandle === null) return false
    if (deps.isSameEntry === undefined) return false
    try {
      return await deps.isSameEntry(dir, options.previousHandle)
    } catch (error) {
      log.warn('Directory identity comparison failed; running backup conservatively', { error })
      return false
    }
  })()
  if (
    !options.ignoreUnchanged &&
    destinationMatches &&
    signature === settings.lastSignature
  ) {
    return { ran: false, reason: 'unchanged', signature, destination }
  }
  if (corpus.entities.length === 0 && corpus.claims.length === 0) {
    return { ran: false, reason: 'empty-corpus' }
  }
  if (options.isReady !== undefined && !options.isReady()) {
    return { ran: false, reason: 'not-ready' }
  }

  try {
    const raw = await deps.buildArchive(corpus)
    // List before writing so a same-second or clock-rollback collision is
    // resolved by reserving a fresh `-N` name; an existing archive is never
    // truncated (issue #1329).
    const stampBase = backupFileName(nowDate).replace(/\.json$/, '')
    const existing = (await deps.listArchives(dir)).filter(isManagedArchiveName)
    const fileName = reserveArchiveName(stampBase, existing)

    // Stage the write under a non-managed name (#1455 PR 4): unverified
    // content must never exist at a managed archive name, even transiently,
    // where rotation or a later run could mistake it for a valid backup.
    const staging = stagingFileName(fileName)
    await deps.writeArchive(dir, staging, raw)

    // Read back and verify the STAGED file (#1455): a close() that silently
    // truncates or a short write must not report success, advance the
    // signature, or rotate away the previous valid archive.
    let readBack: string
    try {
      readBack = await deps.readArchive(dir, staging)
    } catch (error) {
      log.error('Automatic backup staging read-back failed', { error, staging })
      // Delete the unverified staging file so a later run cannot mistake it
      // for a valid archive. A removal failure is logged but must not mask
      // the verification-failed outcome.
      try {
        await deps.removeArchive(dir, staging)
      } catch (removeError) {
        log.warn('Unverified staging file could not be removed', { error: removeError, staging })
      }
      return { ran: false, reason: 'verification-failed', verificationFailed: true, fileName, signature, destination }
    }
    const verification = await deps.verifyArchive(readBack)
    if (!verification.ok) {
      log.error('Automatic backup staging verification failed', {
        staging,
        errors: verification.errors,
      })
      try {
        await deps.removeArchive(dir, staging)
      } catch (removeError) {
        log.warn('Unverified staging file could not be removed', { error: removeError, staging })
      }
      return { ran: false, reason: 'verification-failed', verificationFailed: true, fileName, signature, destination }
    }

    // Promote: write the VERIFIED content to the final managed name (#1455
    // PR 4). The final name only ever receives content that passed
    // verification. On promotion failure, clean up both the staging file and
    // any partial final file so no uncertain artifact survives.
    try {
      await deps.writeArchive(dir, fileName, readBack)
    } catch (error) {
      log.error('Automatic backup promotion write failed', { error, fileName })
      try {
        await deps.removeArchive(dir, staging)
      } catch (removeError) {
        log.warn('Staging file could not be removed after promotion failure', { error: removeError, staging })
      }
      try {
        await deps.removeArchive(dir, fileName)
      } catch (removeError) {
        log.warn('Partial final file could not be removed after promotion failure', { error: removeError, fileName })
      }
      return { ran: false, reason: 'verification-failed', verificationFailed: true, fileName, signature, destination }
    }

    // Verify the PROMOTED file (#1455 PR 4 review): the promotion write
    // itself can be silently truncated, so the final managed name must be
    // read back and verified before success is reported. On failure, remove
    // both the corrupt final file and the staging file.
    let promotedReadBack: string
    try {
      promotedReadBack = await deps.readArchive(dir, fileName)
    } catch (error) {
      log.error('Automatic backup promoted read-back failed', { error, fileName })
      try {
        await deps.removeArchive(dir, fileName)
      } catch (removeError) {
        log.warn('Corrupt final file could not be removed', { error: removeError, fileName })
      }
      try {
        await deps.removeArchive(dir, staging)
      } catch (removeError) {
        log.warn('Staging file could not be removed', { error: removeError, staging })
      }
      return { ran: false, reason: 'verification-failed', verificationFailed: true, fileName, signature, destination }
    }
    const promotedVerification = await deps.verifyArchive(promotedReadBack)
    if (!promotedVerification.ok) {
      log.error('Automatic backup promoted verification failed', {
        fileName,
        errors: promotedVerification.errors,
      })
      try {
        await deps.removeArchive(dir, fileName)
      } catch (removeError) {
        log.warn('Corrupt final file could not be removed', { error: removeError, fileName })
      }
      try {
        await deps.removeArchive(dir, staging)
      } catch (removeError) {
        log.warn('Staging file could not be removed', { error: removeError, staging })
      }
      return { ran: false, reason: 'verification-failed', verificationFailed: true, fileName, signature, destination }
    }

    // Clean up the staging file (best-effort; a leftover staging file is
    // harmless since it never matches the managed archive pattern).
    try {
      await deps.removeArchive(dir, staging)
    } catch (removeError) {
      log.warn('Staging file could not be removed after promotion', { error: removeError, staging })
    }

    // Rotation re-lists so concurrent archives are counted, but only strictly
    // generated names are eligible and the just-written file reserves one
    // retention slot (issue #1329). Rotation only runs after verification
    // passes, so an unverified archive never evicts a previously verified one.
    const names = await deps.listArchives(dir)
    const managed = names.filter(isManagedArchiveName)
    const cleanupFailed = await rotate(deps, dir, managed, settings.keepLast, [fileName])
    return cleanupFailed
      ? { ran: true, fileName, signature, destination, cleanupFailed: true }
      : { ran: true, fileName, signature, destination }
  } catch (error) {
    log.error('Automatic backup failed', { error })
    return { ran: false }
  }
}
