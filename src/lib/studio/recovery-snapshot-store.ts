/**
 * Recovery-snapshot storage (extracted from recovery-helpers.ts, #1327).
 *
 * This module owns the localStorage side of the pre-import backup: the schema
 * keys, the size/TTL/encryption guards, serialization, and the availability
 * signal. `recovery-helpers.ts` keeps the restore itself, which needs the
 * store; keeping the two apart lets the storage half stay testable without a
 * mounted workspace and keeps both files within the size budget.
 */
import type { z } from 'zod'
import type { Entity, Claim } from './types'
import { RecoverySnapshotSchema } from './schema'
import type { ValidatedGraph, ValidatedMindMap, ValidatedLink, ValidatedTag } from './schema'
import type { HistorySnapshot } from './history-snapshot'
import type { SavedGraphView } from './graph-views'
import type { CustomTypeDef } from './custom-types'
import type { SavedSearch } from './saved-searches'
import { isAtRestEncryptionEnabled } from './at-rest-session'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for recovery-snapshot storage logs. */
const log = logger.child({ area: 'store' })

/** localStorage key for the recovery snapshot. */
export const RECOVERY_SNAPSHOT_KEY = 'do-knowledge-studio-recovery'
/** localStorage key recording the timestamp of the immediate pre-import snapshot. */
export const RECOVERY_IMMEDIATE_KEY = 'do-knowledge-studio-recovery-immediate'
/** Time-to-live for recovery snapshots (24 hours). */
export const RECOVERY_TTL_MS = 24 * 60 * 60 * 1000
/** Maximum serialized size in bytes for a recovery snapshot (4 MB). */
export const MAX_RECOVERY_SIZE_BYTES = 4 * 1024 * 1024

export interface RecoverySnapshot {
  entities: Entity[]
  claims: Claim[]
  entityHistory: HistorySnapshot[]
  historyIndex: number
  graph?: ValidatedGraph
  mindMap?: ValidatedMindMap
  links?: ValidatedLink[]
  tags?: ValidatedTag[]
  /** Saved graph views carried with the corpus (#1332). */
  graphViews?: SavedGraphView[]
  /** Custom entity-type definitions carried with the corpus (#1332). */
  customEntityTypes?: CustomTypeDef[]
  /** Saved collections carried with the corpus (ADR 060, #1341). */
  savedSearches?: SavedSearch[]
}

/** Creates a deep-cloned recovery snapshot from the current store state. */
export const buildRecoverySnapshot = (state: {
  entities: Entity[]
  claims: Claim[]
  entityHistory: HistorySnapshot[]
  historyIndex: number
  graph?: ValidatedGraph
  mindMap?: ValidatedMindMap
  links?: ValidatedLink[]
  tags?: ValidatedTag[]
  graphViews?: SavedGraphView[]
  customEntityTypes?: CustomTypeDef[]
  savedSearches?: SavedSearch[]
}): RecoverySnapshot => ({
  entities: structuredClone(state.entities),
  claims: structuredClone(state.claims),
  entityHistory: structuredClone(state.entityHistory),
  historyIndex: state.historyIndex,
  graph: state.graph ? structuredClone(state.graph) : undefined,
  mindMap: state.mindMap ? structuredClone(state.mindMap) : undefined,
  links: state.links ? structuredClone(state.links) : undefined,
  tags: state.tags ? structuredClone(state.tags) : undefined,
  // Always present in NEW snapshots (even empty) so a restore can tell "this
  // corpus had no views/types" apart from "this legacy snapshot predates the
  // fields" (#1332).
  graphViews: structuredClone(state.graphViews ?? []),
  customEntityTypes: structuredClone(state.customEntityTypes ?? []),
  savedSearches: structuredClone(state.savedSearches ?? []),
})

/* ------------------------------------------------------------------------- *
 * Availability signal
 *
 * The snapshot is written by `persistRecoverySnapshot`, which runs inside a
 * store action — long after the shell mounted. A banner that only reads the
 * snapshot on mount therefore never learns that a backup just became
 * available, which is precisely the moment it matters. Subscribers are
 * notified on write and on consume so the offer appears immediately after an
 * import and disappears the moment it is taken.
 * ------------------------------------------------------------------------- */

const availabilitySubscribers = new Set<() => void>()

/** Notifies every subscriber that the restorable-snapshot state may have changed. */
const notifyAvailability = (): void => {
  for (const subscriber of availabilitySubscribers) {
    try {
      subscriber()
    } catch (err) {
      // A misbehaving subscriber must not abort the write path that outlives
      // it, and must never be reported back up as a storage failure (GitNexus
      // on PR #925): the write already happened; this is a listener bug.
      log.error('Recovery availability subscriber threw', { error: err })
    }
  }
}

/**
 * Subscribes to changes in whether a restorable snapshot exists.
 *
 * Returns an unsubscribe function. The notifier holds no store import, so
 * `store.ts` and `slices/*` can call this without breaking init order.
 */
export const subscribeToRecoveryAvailability = (listener: () => void): (() => void) => {
  availabilitySubscribers.add(listener)
  return () => { availabilitySubscribers.delete(listener) }
}

/**
 * Why a recovery snapshot could not be written.
 *
 * `encrypted` is deliberate, not a failure to fix: while the workspace is
 * encrypted, this synchronous localStorage surface would hold the whole corpus
 * in plaintext, so it is suppressed and the encrypted `.dksb` backup is the
 * recovery route instead (ADR 048 §5).
 */
export type RecoveryPersistFailure =
  | 'too-large'
  | 'storage-unavailable'
  | 'unserializable'
  | 'encrypted'

/**
 * Outcome of persisting a pre-import recovery snapshot.
 *
 * `persisted: false` is a real outcome, not an internal detail: the caller is
 * about to destroy the corpus the snapshot was meant to protect, so it must be
 * able to tell the user that no safety net exists rather than reporting a clean
 * import.
 */
export type RecoveryPersistResult =
  | { persisted: true }
  | { persisted: false; reason: RecoveryPersistFailure }

/**
 * Serializes the snapshot envelope exactly as a write would, and reports its
 * byte size — or null when serialization throws (circular state).
 *
 * The guard is against *bytes on disk*, not UTF-16 code units: Unicode-heavy
 * content can double the byte count relative to `.length` (GitNexus on #925).
 * Sharing the measurement keeps the pre-apply estimate (#1333) and the actual
 * write guard from drifting apart.
 */
const serializedRecoverySnapshotSize = (snapshot: RecoverySnapshot): number | null => {
  try {
    return new TextEncoder().encode(
      JSON.stringify({ snapshot, timestamp: 0, ttl: RECOVERY_TTL_MS }),
    ).length
  } catch {
    return null
  }
}

/**
 * Whether the CURRENT corpus would be excluded from a recovery snapshot, and
 * why — or null when a snapshot write would land.
 *
 * This is the pre-commit signal for the restore panel (#1333): a replacement
 * whose recovery copy is a known exclusion can offer a manual backup first.
 * Storage availability cannot be probed without a side effect, so the estimate
 * covers the three knowable exclusions; the import outcome remains the
 * authoritative report.
 */
export const estimateRecoverySnapshotExclusion = (
  snapshot: RecoverySnapshot,
): Exclude<RecoveryPersistFailure, 'storage-unavailable'> | null => {
  if (isAtRestEncryptionEnabled()) return 'encrypted'
  const size = serializedRecoverySnapshotSize(snapshot)
  if (size === null) return 'unserializable'
  if (size > MAX_RECOVERY_SIZE_BYTES) return 'too-large'
  return null
}

/**
 * Persists a recovery snapshot to localStorage with size and TTL guards.
 *
 * Returns whether the write actually happened. A skipped or refused write is
 * reported, never silently swallowed.
 *
 * The failure modes are deliberately NOT treated alike:
 *
 * - `too-large`: the write was refused by *our* size guard while storage is
 *   healthy. Any snapshot still present describes a corpus the user replaced
 *   one import ago, so it is cleared — leaving it would let a later restore
 *   hand back stale data as if it were current.
 * - `storage-unavailable`: storage itself is refusing writes (quota, blocked
 *   site data). `localStorage.removeItem` still succeeds in that state, so
 *   clearing here would **destroy the previous snapshot** — the only copy of
 *   the corpus that is about to be replaced. It is left untouched: a
 *   stale-but-real backup beats no backup, and the banner never claims
 *   otherwise because the snapshot it describes is checked against the schema
 *   and TTL on every read. A *refused* clear in either of the other two paths
 *   is reported as this reason, because that is the true statement about what
 *   is now on disk.
 * - `unserializable`: `JSON.stringify` threw (circular state) — our bug, not
 *   storage's and not a size question. It gets its own reason so the import
 *   toast never tells the user their library was "too large" when nothing was
 *   ever measured (GitNexus on PR #925). It clears, for the same reason
 *   `too-large` does: the snapshot left behind describes the corpus the import
 *   replaces.
 *
 * `log.warn` stays because these paths are hard to reach from a UI test.
 */
export const persistRecoverySnapshot = (snapshot: RecoverySnapshot): RecoveryPersistResult => {
  // Encrypted workspace: no plaintext rollback copy. The import still reports
  // `backupPersisted: false`, so the toast tells the user no safety net was
  // kept rather than claiming a clean swap.
  if (isAtRestEncryptionEnabled()) {
    log.warn('Recovery snapshots are disabled while the workspace is encrypted')
    return { persisted: false, reason: 'encrypted' }
  }

  const timestamp = Date.now()
  let serialized: string
  try {
    serialized = JSON.stringify({ snapshot, timestamp, ttl: RECOVERY_TTL_MS })
  } catch {
    // An unserializable snapshot (circular state) is our bug, not storage's.
    // The snapshot still on disk describes a corpus the import is about to
    // replace, and the import proceeds regardless, so it must not stay
    // restorable — the same reasoning as the oversized branch below, including
    // the refused-clear case (GitNexus on PR #925).
    log.warn('Failed to serialize recovery snapshot')
    return clearRecoverySnapshot()
      ? { persisted: false, reason: 'unserializable' }
      : { persisted: false, reason: 'storage-unavailable' }
  }

  if (new TextEncoder().encode(serialized).length > MAX_RECOVERY_SIZE_BYTES) {
    log.warn('Recovery snapshot exceeds size limit, skipping persistence')
    // Clearing the snapshot that is about to be replaced is what keeps a later
    // restore from handing back the previous corpus. If storage refuses the
    // removal the stale copy survives, so the outcome reports a storage refusal
    // rather than 'too-large' — the user-facing copy for that reason
    // ("this browser refused…") is the one that is actually true, and the
    // 'too-large' copy promises the previous library is gone.
    return clearRecoverySnapshot()
      ? { persisted: false, reason: 'too-large' }
      : { persisted: false, reason: 'storage-unavailable' }
  }

  try {
    localStorage.setItem(RECOVERY_SNAPSHOT_KEY, serialized)
    localStorage.setItem(RECOVERY_IMMEDIATE_KEY, String(timestamp))
  } catch {
    log.warn('Failed to persist recovery snapshot')
    // Deliberately does NOT clear the existing snapshot bytes on disk,
    // but invalidates the immediate-pre-import marker because this import's
    // backup failed, so the surviving snapshot on disk is stale.
    try {
      localStorage.removeItem(RECOVERY_IMMEDIATE_KEY)
    } catch {
      // ignore refusal to remove immediate key
    }
    return { persisted: false, reason: 'storage-unavailable' }
  }
  // Outside the write's try: a throwing subscriber is a listener bug and is
  // contained per-subscriber by `notifyAvailability`, so it can neither be
  // misreported as a storage failure nor abort the caller (GitNexus on PR #925).
  notifyAvailability()
  return { persisted: true }
}

/** Result type for reading a recovery snapshot from localStorage. */
type RecoveryReadResult =
  | { ok: true; data: z.infer<typeof RecoverySnapshotSchema> }
  | { ok: false; error: string }

/**
 * Removes the recovery snapshot from localStorage.
 *
 * Returns whether the key is definitely gone. Callers that promise the snapshot
 * no longer exists must branch on this: a refused removal leaves the previous
 * corpus restorable, and reporting that as "cleared" would be a false statement
 * about the user's safety net (GitNexus on PR #925).
 */
const clearRecoverySnapshot = (): boolean => {
  try {
    localStorage.removeItem(RECOVERY_SNAPSHOT_KEY)
    localStorage.removeItem(RECOVERY_IMMEDIATE_KEY)
    const cleared =
      localStorage.getItem(RECOVERY_SNAPSHOT_KEY) === null &&
      localStorage.getItem(RECOVERY_IMMEDIATE_KEY) === null
    notifyAvailability()
    return cleared
  } catch {
    log.warn('Failed to clear corrupt recovery snapshot')
    return false
  }
}

/**
 * Removes any stored recovery snapshot (enable-encryption purge).
 *
 * Exported so the migration can clear the plaintext copy it is about to make
 * obsolete; returns whether the keys are definitely gone.
 */
export const clearStoredRecoverySnapshot = (): boolean => clearRecoverySnapshot()

/**
 * Consumes the snapshot after a verified restore.
 *
 * Same removal as `clearStoredRecoverySnapshot`, named for the restore path:
 * the caller has already proven the corpus landed, so this is the point of no
 * return. Returns whether the key is really gone (a refused removal leaves the
 * backup restorable, and the caller must report that).
 */
export const consumeRecoverySnapshot = (): boolean => clearRecoverySnapshot()

/**
 * Reads and validates the recovery snapshot from localStorage, returning it if
 * valid.
 *
 * Never throws. The two ways it can fail are kept apart on purpose, because
 * only one of them justifies destroying the stored bytes:
 *
 * - storage unreadable (blocked site data, `SecurityError`): the snapshot is
 *   not known to be bad, so it is left alone and the real cause is surfaced.
 * - bytes present but unparseable or schema-invalid: genuinely useless, so it
 *   is cleared rather than left to fail every future attempt.
 */
export const readRecoverySnapshot = (): RecoveryReadResult => {
  // Never read (or clear) a plaintext snapshot while encryption is enabled: the
  // bytes may predate the setting, and offering them would restore a corpus the
  // user asked to keep encrypted at rest.
  if (isAtRestEncryptionEnabled()) {
    return {
      ok: false,
      error: 'Recovery snapshots are not kept while the workspace is encrypted.',
    }
  }
  let raw: string | null
  try {
    raw = localStorage.getItem(RECOVERY_SNAPSHOT_KEY)
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Recovery snapshot storage is unavailable.',
    }
  }
  if (!raw) return { ok: false, error: 'No recovery snapshot found.' }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    clearRecoverySnapshot()
    return { ok: false, error: 'Recovery snapshot is corrupted.' }
  }

  const result = RecoverySnapshotSchema.safeParse(parsed)
  if (!result.success) {
    clearRecoverySnapshot()
    return { ok: false, error: 'Recovery snapshot is corrupted.' }
  }

  const { timestamp, ttl } = result.data
  if (Date.now() - timestamp > (ttl ?? RECOVERY_TTL_MS)) {
    clearRecoverySnapshot()
    return { ok: false, error: 'Recovery snapshot has expired.' }
  }
  return { ok: true, data: result.data }
}

/** Helper checking whether a snapshot timestamp matches the immediate pre-import marker. */
const checkIsImmediate = (timestamp: number): boolean => {
  try {
    const val = localStorage.getItem(RECOVERY_IMMEDIATE_KEY)
    return val === String(timestamp)
  } catch {
    return false
  }
}

/** Human-readable summary of a restorable pre-import snapshot. */
export type RecoverySnapshotSummary = {
  entityCount: number
  claimCount: number
  timestamp: number
  isImmediatePreImport: boolean
}

/**
 * Describes the pre-import snapshot without applying it.
 *
 * Used by the restore banner to decide whether it has anything to offer. It
 * shares `readRecoverySnapshot` so an expired or corrupt snapshot is discarded
 * exactly as it would be on a real restore — otherwise the banner would
 * advertise a backup that the restore path would then refuse.
 */
export const describeRecoverySnapshot = (): RecoverySnapshotSummary | null => {
  // `readRecoverySnapshot` is contractually non-throwing, which matters here:
  // this runs from an effect in the app shell, where a throw would take the
  // whole workspace down over an unrelated leftover backup. The contract is
  // pinned by a test rather than a redundant try/catch.
  const result = readRecoverySnapshot()
  if (!result.ok) return null
  return {
    entityCount: result.data.snapshot.entities.length,
    claimCount: result.data.snapshot.claims.length,
    timestamp: result.data.timestamp,
    isImmediatePreImport: checkIsImmediate(result.data.timestamp),
  }
}
