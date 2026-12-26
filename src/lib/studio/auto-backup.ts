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
import type { SavedSearch } from './saved-searches'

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
  /**
   * Folder the last successful run wrote into, so schedule state is
   * destination-specific (issue #1331). Optional so settings stored by
   * earlier builds still parse; normalized to null on load.
   */
  lastRunDestination: z.string().nullable().optional(),
  /**
   * Explicit user acknowledgment that backup archives are plaintext (#1455
   * PR 5). When the workspace uses at-rest encryption, archives written to
   * the chosen folder are NOT encrypted — the user must acknowledge this
   * before the first write. Optional so earlier settings still parse.
   */
  plaintextAcknowledged: z.boolean().optional(),
})

/** Auto-backup settings. */
export type AutoBackupSettings = z.infer<typeof AutoBackupSettingsSchema>

/**
 * Safe default: scheduling stays off unless the user opted in (issue #1334) —
 * missing, unreadable, or malformed settings must never re-arm unencrypted
 * scheduled exports. The panel suggests {@link SUGGESTED_AUTO_BACKUP_CADENCE}.
 */
export const DEFAULT_AUTO_BACKUP_SETTINGS: AutoBackupSettings = {
  cadence: 'off',
  keepLast: 4,
  lastRunAt: null,
  lastSignature: null,
  lastRunDestination: null,
  plaintextAcknowledged: false,
}

/** Cadence the panel suggests when auto-backup is off (issue #1334). */
export const SUGGESTED_AUTO_BACKUP_CADENCE: BackupCadence = 'weekly'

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

/** Parse stored settings; invalid, absent, or unreadable values fall back to off (issue #1334). */
export const loadAutoBackupSettings = (storage: Storage | null = null): AutoBackupSettings => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
  try {
    const raw = store.getItem(AUTO_BACKUP_SETTINGS_KEY)
    if (raw === null) return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
    const parsed = AutoBackupSettingsSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
    // Settings stored before issue #1331 lack the destination field; fill it
    // so destination comparisons always see a string-or-null. Settings stored
    // before #1455 PR 5 lack the plaintext acknowledgment; default to false
    // so at-rest workspaces must explicitly approve plaintext archives.
    return { lastRunDestination: null, plaintextAcknowledged: false, ...parsed.data }
  } catch (error) {
    log.warn('Auto-backup settings could not be read; using defaults', { error })
    return { ...DEFAULT_AUTO_BACKUP_SETTINGS }
  }
}

/**
 * Persists settings and reports success (issue #1334): a blocked localStorage
 * must surface in the UI instead of silently discarding the user's choice.
 */
export const saveAutoBackupSettings = (
  settings: AutoBackupSettings,
  storage: Storage | null = null,
): boolean => {
  const store = storage ?? getSafeLocalStorage()
  if (store === null) {
    log.warn('Auto-backup settings could not be saved: localStorage unavailable')
    return false
  }
  try {
    store.setItem(AUTO_BACKUP_SETTINGS_KEY, JSON.stringify(settings))
    return true
  } catch (error) {
    log.warn('Auto-backup settings could not be saved', { error })
    return false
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

/** Version prefix of the corpus-change signature (issue #1330). */
export const CORPUS_SIGNATURE_VERSION = 'v2'

/** Persisted corpus components the change signature must cover (issue #1330). */
export interface CorpusSignatureInput {
  entities: readonly unknown[]
  claims: readonly unknown[]
  graph?: unknown
  mindMap?: unknown
  links?: unknown
  tags?: unknown
  graphViews?: unknown
  customEntityTypes?: CustomTypeDef[] | null
  /** Saved collections (ADR 060); renaming or deleting one re-arms the gate. */
  savedSearches?: SavedSearch[] | null
}

/**
 * Versioned corpus-change signal for the schedule gate (issue #1330).
 *
 * Every persisted component is fingerprinted over its full JSON — full entity
 * and claim records (catching same-timestamp replacements), graph, mind map,
 * links, tags, saved graph views, custom type definitions, and saved
 * collections. Volatile export
 * metadata (`exportedAt`/`appVersion`) is not part of the corpus input and
 * never enters the fingerprint. The `v2:` prefix means a legacy signature
 * (counts + newest `updatedAt`) never matches, so the first run after this
 * change takes one fresh backup and re-baselines. Adding the collections
 * component kept the `v2:` prefix deliberately (same safe direction): an
 * upgraded profile takes one spurious backup on an idle corpus, then
 * re-baselines. Computed once per runner invocation, only when a run is due
 * — never on the typing path.
 */
export const corpusSignature = (input: CorpusSignatureInput): string => {
  const components = [
    input.entities,
    input.claims,
    input.graph,
    input.mindMap,
    input.links,
    input.tags,
    input.graphViews,
    input.customEntityTypes ?? [],
    // Absent and empty collections fingerprint identically: a fresh profile
    // and a profile that never saved a collection must not look different.
    input.savedSearches ?? [],
  ]
  const fingerprints = components.map((component) => fingerprintString(JSON.stringify(component ?? null)))
  return `${CORPUS_SIGNATURE_VERSION}:${fingerprints.join(':')}`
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

/**
 * Nulls the destination-specific run state when the connected folder is not
 * the one the schedule last ran against (issue #1331), persisting the
 * re-baseline so the next due check starts fresh in that folder. Returns the
 * settings to run with, or the input untouched when the destination already
 * matches.
 *
 * `identityMatches` (#1455): when provided, overrides the name comparison
 * with the result of an `isSameEntry()` check. `false` means the handles are
 * confirmed distinct — or identity could not be determined — so the run
 * state is re-baselined even when the display names match. `undefined`
 * preserves the legacy name-only comparison for callers that have not yet
 * adopted identity checking.
 */
export const rebaselineForDestination = (
  settings: AutoBackupSettings,
  destination: string,
  storage: Storage | null = null,
  identityMatches?: boolean,
): AutoBackupSettings => {
  const matches = identityMatches ?? settings.lastRunDestination === destination
  if (matches) return settings
  const next: AutoBackupSettings = {
    ...settings,
    lastRunAt: null,
    lastSignature: null,
    lastRunDestination: destination,
  }
  if (!saveAutoBackupSettings(next, storage)) {
    log.warn('Auto-backup destination re-baseline could not be saved', { destination })
  }
  return next
}

/** Timestamped archive filename: `dks-backup-YYYYMMDD-HHmmss.json`. */
export const backupFileName = (now: Date = new Date()): string => {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`
  return `dks-backup-${stamp}.json`
}

/** Prefix shared by every archive this feature writes (ADR 059 §5). */
export const AUTO_BACKUP_FILE_PREFIX = 'dks-backup-'
/** Extension written by this feature (manual downloads use the same format). */
export const AUTO_BACKUP_FILE_SUFFIX = '.dksb'

/**
 * Strict pattern for archive names this feature generated (issue #1329):
 * `dks-backup-YYYYMMDD-HHmmss.dksb` plus `-N` disambiguators for same-second
 * runs. Anything else — user-renamed copies, notes, other exports — is never
 * touched by rotation.
 */
export const MANAGED_ARCHIVE_PATTERN = /^dks-backup-\d{8}-\d{6}(?:-\d+)?\.dksb$/

/** True only for archive names this feature generated. */
export const isManagedArchiveName = (name: string): boolean => MANAGED_ARCHIVE_PATTERN.test(name)

/** Suffix number of the first collision disambiguator (`-1`). */
const FIRST_COLLISION_SUFFIX = 1

/**
 * Picks a non-colliding archive name for this run: the plain stamp when free,
 * otherwise the first free `-N` disambiguator. Existing archives are never
 * truncated by a same-second or clock-rollback collision (issue #1329).
 */
export const reserveArchiveName = (stampBase: string, existingNames: readonly string[]): string => {
  const taken = new Set(existingNames)
  const plain = `${stampBase}${AUTO_BACKUP_FILE_SUFFIX}`
  if (!taken.has(plain)) return plain
  let suffix = FIRST_COLLISION_SUFFIX
  let candidate = `${stampBase}-${suffix}${AUTO_BACKUP_FILE_SUFFIX}`
  while (taken.has(candidate)) {
    suffix += 1
    candidate = `${stampBase}-${suffix}${AUTO_BACKUP_FILE_SUFFIX}`
  }
  return candidate
}

/**
 * Returns the filenames to delete so at most `keepLast` managed archives
 * survive (input newest first). `protectedNames` — the just-written archive —
 * are excluded from deletion, and each reserves one retention slot, so only
 * `keepLast - protectedNames.length` older files are retained beyond the
 * newest. When the reservation fills the entire budget (keepLast=1 with one
 * protected file) rotation deletes nothing (ADR 059 §5, issue #1329).
 */
export const rotationVictims = (
  existingNewestFirst: string[],
  keepLast: number,
  protectedNames: readonly string[] = [],
): string[] => {
  const protectedSet = new Set(protectedNames)
  const candidates = existingNewestFirst.filter((name) => !protectedSet.has(name))
  const retainedOthers = keepLast - protectedNames.length
  if (retainedOthers <= 0) return []
  return candidates.slice(retainedOthers)
}
