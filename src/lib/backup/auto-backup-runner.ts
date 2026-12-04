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
  type AutoBackupSettings,
} from '@/lib/studio/auto-backup'
import {
  queryBackupPermission,
  type DirectoryHandle,
} from './auto-backup-store'

/** Subsystem tag for auto-backup logs. */
const log = logger.child({ area: 'backup' })

/** Prefix shared by every archive this feature writes (rotation filter). */
export const AUTO_BACKUP_FILE_PREFIX = 'dks-backup-'
/** Extension written by this feature (manual downloads use the same format). */
export const AUTO_BACKUP_FILE_SUFFIX = '.dksb'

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

/** Outcome of one runner invocation; drives toasts and panel status. */
export interface AutoBackupOutcome {
  ran: boolean
  reason?: 'off' | 'not-due' | 'no-directory' | 'no-permission' | 'unchanged' | 'empty-corpus'
  fileName?: string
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
      .filter((name) => name.startsWith(AUTO_BACKUP_FILE_PREFIX) && name.endsWith(AUTO_BACKUP_FILE_SUFFIX))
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
 * Deletes every archived name beyond `keepLast` (input is newest first).
 * Deletion failures are logged, never fatal: an unremovable old archive must
 * not stop the new backup from existing.
 */
const rotate = async (
  deps: AutoBackupDeps,
  dir: DirectoryHandle,
  names: string[],
  keepLast: number,
): Promise<void> => {
  const victims = names.slice(Math.max(0, keepLast))
  for (const name of victims) {
    try {
      await deps.removeArchive(dir, name)
    } catch (error) {
      log.warn('Old auto-backup archive could not be removed', { error, name })
    }
  }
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
  /** Manual runs bypass the schedule gates; the folder and corpus gates stay. */
  options: { ignoreSchedule?: boolean } = {},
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
  const signature = corpusSignature(corpus)
  if (signature === settings.lastSignature) return { ran: false, reason: 'unchanged' }
  if (corpus.entities.length === 0 && corpus.claims.length === 0) {
    return { ran: false, reason: 'empty-corpus' }
  }

  try {
    const raw = await deps.buildArchive(corpus)
    const fileName = `${backupFileName(nowDate).replace(/\.json$/, '')}${AUTO_BACKUP_FILE_SUFFIX}`
    await deps.writeArchive(dir, fileName, raw)
    const names = await deps.listArchives(dir)
    await rotate(deps, dir, names, settings.keepLast)
    return { ran: true, fileName }
  } catch (error) {
    log.error('Automatic backup failed', { error })
    return { ran: false }
  }
}
