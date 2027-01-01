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
import { withAutoBackupLock, type AutoBackupLockManager } from './auto-backup-lock'
import { defaultRunId, removeBestEffort, sameDirectory } from './auto-backup-support'

/** Subsystem tag for auto-backup logs. */
const log = logger.child({ area: 'backup' })

/**
 * Staging filename for a managed archive name (#1455 PR 4). Starts with '.'
 * and carries a `.tmp` suffix so `isManagedArchiveName` never matches it —
 * rotation and `reserveArchiveName` never see staging files, and a crash
 * mid-attempt leaves an obvious orphan rather than a corrupt managed archive.
 */
/** Builds an invocation-owned staging name so cleanup never touches another run's file (#1506). */
export const stagingFileName = (fileName: string, runId: string): string =>
  `.dks-staging-${fileName}.${runId}.tmp`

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
  /** LockManager override; defaults to `navigator.locks` (#1506). */
  locks?: AutoBackupLockManager | undefined
  /** Unique per-invocation token for staging ownership (#1506). */
  newRunId?: () => string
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
  | 'destination-changed'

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
  /**
   * Returns the folder currently connected to auto-backup, re-checked inside
   * the exclusive section after waiting (#1506). `null` means disconnected.
   */
  getCurrentDirectory?: () => Promise<DirectoryHandle | null>
  /**
   * Re-reads and re-baselines settings inside the exclusive section after
   * waiting (#1506). May await storage, so callers can resolve the latest
   * last-run folder before comparing destinations.
   */
  getLatestSettings?: () => AutoBackupSettings | Promise<AutoBackupSettings>
  /**
   * Advances settings and last-run state inside the exclusive section after a
   * verified archive lands and rotation completes (#1506).
   */
  onSuccess?: (outcome: AutoBackupOutcome) => void | Promise<void>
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
 * Runs one backup inside the shared exclusive section. Never throws: every
 * gate returns a structured outcome, and write failures are logged with
 * `ran: false` so the caller can toast without advancing `lastRunAt`.
 */
const runAutoBackupExclusive = async (
  settings: AutoBackupSettings,
  corpus: AutoBackupCorpus,
  dir: DirectoryHandle | null,
  deps: AutoBackupDeps,
  options: AutoBackupOptions = {},
): Promise<AutoBackupOutcome> => {
  // Re-read settings inside the lock so a queued run sees the advancement a
  // previous run committed before releasing it (#1506).
  const activeSettings =
    options.getLatestSettings !== undefined ? await options.getLatestSettings() : settings
  const nowDate = deps.now()
  if (!options.ignoreSchedule) {
    if (activeSettings.cadence === 'off') return { ran: false, reason: 'off' }
    if (!deps.isDue(activeSettings, nowDate.getTime())) return { ran: false, reason: 'not-due' }
  }
  if (dir === null) return { ran: false, reason: 'no-directory' }
  // Re-check destination after waiting for the lock (#1506): a queued run
  // must not write into a folder that was disconnected or replaced.
  if (options.getCurrentDirectory !== undefined) {
    const currentDir = await options.getCurrentDirectory()
    if (currentDir === null) return { ran: false, reason: 'no-directory' }
    // Fail closed when folder identity cannot be confirmed.
    if ((await sameDirectory(currentDir, dir, deps)) !== true) {
      return { ran: false, reason: 'destination-changed' }
    }
  }
  if ((await queryBackupPermission(dir)) !== 'granted') {
    return { ran: false, reason: 'no-permission' }
  }
  // Plaintext acknowledgment gate (#1455 PR 5): when the workspace uses
  // at-rest encryption, folder archives are NOT encrypted. The user must
  // explicitly acknowledge this before any write — scheduled or manual.
  if (options.requirePlaintextAck === true && activeSettings.plaintextAcknowledged !== true) {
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
      return activeSettings.lastRunDestination === destination
    }
    if (options.previousHandle === null) return false
    return (await sameDirectory(dir, options.previousHandle, deps)) === true
  })()
  if (
    !options.ignoreUnchanged &&
    destinationMatches &&
    signature === activeSettings.lastSignature
  ) {
    return { ran: false, reason: 'unchanged', signature, destination }
  }
  if (corpus.entities.length === 0 && corpus.claims.length === 0) {
    return { ran: false, reason: 'empty-corpus' }
  }
  if (options.isReady !== undefined && !options.isReady()) {
    return { ran: false, reason: 'not-ready' }
  }
  const verificationFailure = (fileName: string): AutoBackupOutcome => ({
    ran: false,
    reason: 'verification-failed',
    verificationFailed: true,
    fileName,
    signature,
    destination,
  })

  try {
    const raw = await deps.buildArchive(corpus)
    // List before writing so a same-second or clock-rollback collision is
    // resolved by reserving a fresh `-N` name; an existing archive is never
    // truncated (issue #1329).
    const stampBase = backupFileName(nowDate).replace(/\.json$/, '')
    const existing = (await deps.listArchives(dir)).filter(isManagedArchiveName)
    const fileName = reserveArchiveName(stampBase, existing)

    // Stage the write under an invocation-owned, non-managed name (#1455,
    // #1506): unverified content must never exist at a managed archive name,
    // and cleanup must never touch another run's staging file.
    const runId = (deps.newRunId ?? defaultRunId)()
    const staging = stagingFileName(fileName, runId)
    await deps.writeArchive(dir, staging, raw)

    // Read back and verify the STAGED file (#1455): a close() that silently
    // truncates or a short write must not report success, advance the
    // signature, or rotate away the previous valid archive. The read-back
    // must be the archive this invocation intended to write (#1506) — a
    // different valid archive must not pass.
    let readBack: string
    try {
      readBack = await deps.readArchive(dir, staging)
    } catch (error) {
      log.error('Automatic backup staging read-back failed', { error, staging })
      await removeBestEffort(deps, dir, staging)
      return verificationFailure(fileName)
    }
    if (readBack !== raw) {
      log.error('Automatic backup staging read-back did not match intended archive', { staging })
      await removeBestEffort(deps, dir, staging)
      return verificationFailure(fileName)
    }
    const verification = await deps.verifyArchive(readBack)
    if (!verification.ok) {
      log.error('Automatic backup staging verification failed', {
        staging,
        errors: verification.errors,
      })
      await removeBestEffort(deps, dir, staging)
      return verificationFailure(fileName)
    }

    // Promote: write the VERIFIED content to the final managed name (#1455
    // PR 4). The final name only ever receives content that passed
    // verification. On promotion failure, clean up both the staging file and
    // any partial final file so no uncertain artifact survives.
    try {
      await deps.writeArchive(dir, fileName, readBack)
    } catch (error) {
      log.error('Automatic backup promotion write failed', { error, fileName })
      await removeBestEffort(deps, dir, staging)
      await removeBestEffort(deps, dir, fileName)
      return verificationFailure(fileName)
    }

    // Verify the PROMOTED file (#1455 PR 4 review): read-back must also match
    // the intended archive (#1506). On verification failure, remove both our
    // final file and our staging file.
    let promotedReadBack: string
    try {
      promotedReadBack = await deps.readArchive(dir, fileName)
    } catch (error) {
      log.error('Automatic backup promoted read-back failed', { error, fileName })
      await removeBestEffort(deps, dir, fileName)
      await removeBestEffort(deps, dir, staging)
      return verificationFailure(fileName)
    }
    if (promotedReadBack !== raw) {
      // A different valid archive is not ours: never delete another run's
      // file; remove only this invocation's staging artifact.
      log.error('Automatic backup promoted file did not match intended archive', { fileName })
      await removeBestEffort(deps, dir, staging)
      return verificationFailure(fileName)
    }
    const promotedVerification = await deps.verifyArchive(promotedReadBack)
    if (!promotedVerification.ok) {
      log.error('Automatic backup promoted verification failed', {
        fileName,
        errors: promotedVerification.errors,
      })
      await removeBestEffort(deps, dir, fileName)
      await removeBestEffort(deps, dir, staging)
      return verificationFailure(fileName)
    }

    // Clean up our staging file (best-effort; a leftover staging file is
    // harmless since it never matches the managed archive pattern).
    await removeBestEffort(deps, dir, staging)

    // Rotation re-lists so concurrent archives are counted, but only strictly
    // generated names are eligible and the just-written file reserves one
    // retention slot (issue #1329). Rotation only runs after verification
    // passes, so an unverified archive never evicts a previously verified one.
    const names = await deps.listArchives(dir)
    const managed = names.filter(isManagedArchiveName)
    const cleanupFailed = await rotate(deps, dir, managed, activeSettings.keepLast, [fileName])
    const outcome: AutoBackupOutcome = cleanupFailed
      ? { ran: true, fileName, signature, destination, cleanupFailed: true }
      : { ran: true, fileName, signature, destination }
    // Settings advancement runs inside the exclusive section (#1506), so a
    // queued run reads committed state as soon as it acquires the lock.
    if (options.onSuccess !== undefined) {
      try {
        await options.onSuccess(outcome)
      } catch (error) {
        log.error('Auto-backup success commit failed', { error })
      }
    }
    return outcome
  } catch (error) {
    log.error('Automatic backup failed', { error })
    return { ran: false }
  }
}

/**
 * Runs one backup inside the shared exclusive section for scheduled and
 * manual entry points (#1506). Never throws.
 */
export const runAutoBackup = async (
  settings: AutoBackupSettings,
  corpus: AutoBackupCorpus,
  dir: DirectoryHandle | null,
  deps: AutoBackupDeps,
  options: AutoBackupOptions = {},
): Promise<AutoBackupOutcome> =>
  withAutoBackupLock(
    () => runAutoBackupExclusive(settings, corpus, dir, deps, options),
    { locks: deps.locks },
  )
