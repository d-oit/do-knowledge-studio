/**
 * Auto-backup runner (ADR 059 §4–5, §7).
 *
 * Orchestrates one scheduled backup: due + corpus-changed gates, verified
 * `.dksb` build, single-file write into the chosen directory, rotation, and
 * settings advance. Dependencies are injected so the whole flow is testable
 * without a real File System Access directory.
 */
import { buildBackupArchive } from '@/lib/backup/archive'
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
  /** Deletes one archive by name. */
  removeArchive: (dir: DirectoryHandle, name: string) => Promise<void>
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
  removeArchive: async (handle, name) => {
    await handle.removeEntry(name)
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
  // Computed once, only when a run is due; the outcome carries it so the
  // caller advances settings without recomputing (issue #1330).
  const signature = corpusSignature(corpus)
  const destination = dir.name
  // The stored signature belongs to lastRunDestination only: after a folder
  // switch it must not suppress the first run into the new folder (#1331).
  const destinationMatches = settings.lastRunDestination === destination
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
    await deps.writeArchive(dir, fileName, raw)
    // Rotation re-lists so concurrent archives are counted, but only strictly
    // generated names are eligible and the just-written file reserves one
    // retention slot (issue #1329).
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
