/**
 * Scheduled auto-backups (#1136).
 *
 * Pure schedule/rotation logic: cadence gating, timestamped archive naming,
 * and bounded rotation. Callers inject `now`; persistence and download stay
 * in the UI layer so this module is trivially testable.
 */
import { z } from 'zod'
import { logger } from '@/lib/logging/logger'
import { getSafeLocalStorage } from './canonical-storage-meta'
import type { CustomTypeDef } from './custom-types'

/** Subsystem tag for auto-backup logs. */
const log = logger.child({ area: 'backup' })

/** Supported auto-backup cadences. */
export const BACKUP_CADENCES = ['off', 'daily', 'weekly'] as const

/** Backup cadence. */
export type BackupCadence = (typeof BACKUP_CADENCES)[number]

/** Zod schema for auto-backup settings. */
export const AutoBackupSettingsSchema = z.object({
  cadence: z.enum(BACKUP_CADENCES),
  keepLast: z.number().int().min(1).max(30),
  lastRunAt: z.string().nullable(),
  /** Corpus signature at the last successful run; skips rewriting an idle corpus. */
  lastSignature: z.string().nullable(),
})

/** Auto-backup settings. */
export type AutoBackupSettings = z.infer<typeof AutoBackupSettingsSchema>

/** Sensible default: weekly, keep 4, never run. */
export const DEFAULT_AUTO_BACKUP_SETTINGS: AutoBackupSettings = {
  cadence: 'weekly',
  keepLast: 4,
  lastRunAt: null,
  lastSignature: null,
}

/** localStorage key for the schedule metadata (never corpus, ADR 059 §3). */
export const AUTO_BACKUP_SETTINGS_KEY = 'dks-auto-backup-settings-v1'

/** localStorage key for the newest successful backup of any kind (ADR 059 §6). */
export const LAST_BACKUP_AT_KEY = 'dks-last-backup-at'

/**
 * localStorage key marking the profile's first reminder check (ADR 059 §6):
 * "N days without a backup" needs a start-of-clock for profiles that never
 * backed up, so the banner never nags a brand-new profile.
 */
export const PROFILE_SINCE_KEY = 'dks-profile-since-v1'

/** Reads the profile-age marker, writing it on first sight when writable. */
export const readProfileSince = (storage: Storage | null = null): string | null => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) return null
  try {
    const existing = store.getItem(PROFILE_SINCE_KEY)
    if (existing !== null) return existing
    const now = new Date().toISOString()
    store.setItem(PROFILE_SINCE_KEY, now)
    return now
  } catch (error) {
    log.warn('Profile-age marker could not be read or written', { error })
    return null
  }
}

/** Parse stored settings; invalid or absent values fall back to the default. */
export const loadAutoBackupSettings = (storage: Storage | null = null): AutoBackupSettings => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
  try {
    const raw = store.getItem(AUTO_BACKUP_SETTINGS_KEY)
    if (raw === null) return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
    const parsed = AutoBackupSettingsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : { ...DEFAULT_AUTO_BACKUP_SETTINGS }
  } catch (error) {
    log.warn('Auto-backup settings could not be read; using defaults', { error })
    return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
  }
}

/** Persist settings; a blocked localStorage only logs (backups stay off next session). */
export const saveAutoBackupSettings = (
  settings: AutoBackupSettings,
  storage: Storage | null = null,
): void => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) {
    log.warn('Auto-backup settings could not be saved: localStorage unavailable')
    return
  }
  try {
    store.setItem(AUTO_BACKUP_SETTINGS_KEY, JSON.stringify(settings))
  } catch (error) {
    log.warn('Auto-backup settings could not be saved', { error })
  }
}

/** Reads the newest successful backup timestamp (manual or automatic), if any. */
export const readLastBackupAt = (storage: Storage | null = null): string | null => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) return null
  try {
    return store.getItem(LAST_BACKUP_AT_KEY)
  } catch (error) {
    log.warn('Last-backup timestamp could not be read', { error })
    return null
  }
}

/** Records a successful backup (manual download included) for the reminder banner. */
export const writeLastBackupAt = (now: Date = new Date(), storage: Storage | null = null): void => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) return
  try {
    store.setItem(LAST_BACKUP_AT_KEY, now.toISOString())
  } catch (error) {
    log.warn('Last-backup timestamp could not be saved', { error })
  }
}

/** FNV-1a 32-bit offset basis: the algorithm's defined starting hash. */
const FNV_OFFSET_BASIS = 0x811c9dc5
/** FNV-1a 32-bit prime: the algorithm's defined multiplier. */
const FNV_PRIME = 0x01000193

/** Short deterministic fingerprint of a string (FNV-1a, base-36). */
const fingerprintString = (value: string): string => {
  let hash = FNV_OFFSET_BASIS
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME)
  }
  return (hash >>> 0).toString(36)
}

/**
 * Cheap corpus-change signal for the schedule gate: record counts, the
 * newest `updatedAt` (ISO strings sort lexically), and fingerprints of the
 * custom type definitions and entity property values. A save bumps
 * `updatedAt`, so any write re-arms the gate; type/field edits touch no
 * entity timestamp, so without the fingerprints a definition-only change
 * would leave the gate disarmed and skip a backup whose canvas payload
 * actually changed (Plan 244 follow-up).
 */
export const corpusSignature = (input: {
  entities: { updatedAt?: string; properties?: Record<string, string> }[]
  claims: { updatedAt?: string }[]
  customEntityTypes?: CustomTypeDef[] | null
}): string => {
  const newestOf = (rows: { updatedAt?: string }[]): string =>
    rows.reduce<string>((acc, row) => {
      const updated = row.updatedAt ?? ''
      return updated > acc ? updated : acc
    }, '')
  const newest = [newestOf(input.entities), newestOf(input.claims)].reduce(
    (acc, value) => (value > acc ? value : acc),
    '',
  )
  const typeFingerprint = fingerprintString(JSON.stringify(input.customEntityTypes ?? []))
  // Entries serialize as JSON, not `key=value` joined by commas: raw joining
  // lets `{ a: 'x,b=y' }` and `{ a: 'x', b: 'y' }` share a fingerprint, so a
  // property change could pass as an unchanged corpus and skip its backup.
  const propertyFingerprint = fingerprintString(
    JSON.stringify(
      input.entities.map((entity) => {
        const props = entity.properties ?? {}
        return Object.keys(props)
          .sort()
          .map((key) => [key, props[key]])
      }),
    ),
  )
  return `${input.entities.length}:${input.claims.length}:${newest === '' ? 'none' : newest}:${typeFingerprint}:${propertyFingerprint}`
}

/** Milliseconds per cadence step (weekly = 7 days). */
export const CADENCE_INTERVAL_MS: Record<Exclude<BackupCadence, 'off'>, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
}

/** True when a backup should run now (injectable clock for tests). */
export const isBackupDue = (settings: AutoBackupSettings, now: number = Date.now()): boolean => {
  if (settings.cadence === 'off') return false
  if (settings.lastRunAt === null) return true
  const last = Date.parse(settings.lastRunAt)
  if (Number.isNaN(last)) return true
  return now - last >= CADENCE_INTERVAL_MS[settings.cadence]
}

/** Timestamped archive filename: `dks-backup-YYYYMMDD-HHmmss.json`. */
export const backupFileName = (now: Date = new Date()): string => {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`
  return `dks-backup-${stamp}.json`
}

/** Returns the filenames to delete so only `keepLast` newest survive. */
export const rotationVictims = (existingNewestFirst: string[], keepLast: number): string[] =>
  keepLast <= 0 ? [...existingNewestFirst] : existingNewestFirst.slice(keepLast)
