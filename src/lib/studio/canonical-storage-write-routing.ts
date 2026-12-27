/**
 * Session write-routing state for the canonical-envelope write path.
 *
 * Split out of `canonical-storage-write.ts` (plan 264 #19) so the queue and
 * the routing state that feeds it are separately readable. This module owns:
 *
 * - sticky legacy routing (a session where IndexedDB is unavailable or a
 *   migration failed),
 * - the newest envelope a retry may re-attempt (#1326),
 * - the once-per-lock / once-per-unlock warning latches,
 * - the raw-envelope cache the quarantine path reads without a second read.
 *
 * It holds no queue and performs no writes; `canonical-storage-write.ts`
 * reads this state when a write actually runs.
 */
import type { StorageValue } from 'zustand/middleware'

/**
 * Sticky legacy routing for a session where IndexedDB is unavailable or a
 * migration failed. A version-mismatch read is NOT sticky: zustand's migration
 * path runs next and its successful write must move the envelope to IDB.
 */
let preferLegacy = false
/**
 * The newest envelope this session attempted to persist, for retry (#1326).
 * Set when a write actually runs, not when it is queued: a retry must resolve
 * its target at its own serialized turn so it can never re-order an older
 * envelope after a newer queued one (plan 264 #18).
 */
let latestEnvelope: StorageValue<unknown> | null = null
/**
 * Log the locked-workspace write refusal once per lock, not once per keystroke.
 * Reset when a write succeeds, which can only happen with a key installed.
 */
let lockedWriteWarned = false
/**
 * Log the unlock-window write refusal once per unlock, not once per keystroke.
 * Kept separate from `lockedWriteWarned` so a refused unlock-window write does
 * not silence the next genuine locked-workspace warning.
 */
let unlockWriteWarned = false
/** Raw bytes of the last-read canonical envelope. */
let cachedRaw: string | null = null
/** Whether the last read produced a decodable envelope value. */
let hasCachedEnvelope = false
/** Log the lease-denied write refusal once per denial, not once per keystroke. */
let leaseDeniedWarned = false

/** Whether this session is stuck routing writes to the legacy key. */
export const isLegacyPreferred = (): boolean => preferLegacy

/** Sticks (or clears) the session's legacy routing; startup fallbacks only. */
export const setLegacyPreferred = (preferred: boolean): void => {
  preferLegacy = preferred
}

/** Clears the locked/unlock warning latches so the next lock warns again. */
export const resetLockedWriteWarning = (): void => {
  lockedWriteWarned = false
  unlockWriteWarned = false
}

/** Whether the locked-workspace refusal was already logged this lock. */
export const wasLockedWriteWarned = (): boolean => lockedWriteWarned

/** Records that the locked-workspace refusal was logged. */
export const markLockedWriteWarned = (): void => {
  lockedWriteWarned = true
}

/** Whether the unlock-window refusal was already logged this unlock. */
export const wasUnlockWriteWarned = (): boolean => unlockWriteWarned

/** Records that the unlock-window refusal was logged. */
export const markUnlockWriteWarned = (): void => {
  unlockWriteWarned = true
}

/** Clears both latches after a successful write (a key must be installed). */
export const clearWriteWarningLatches = (): void => {
  lockedWriteWarned = false
  unlockWriteWarned = false
  leaseDeniedWarned = false
}

/** Whether the lease-denied refusal was already logged this denial. */
export const wasLeaseDeniedWarned = (): boolean => leaseDeniedWarned

/** Records that the lease-denied refusal was logged. */
export const markLeaseDeniedWarned = (): void => {
  leaseDeniedWarned = true
}

/** The newest accepted envelope, i.e. the retry target at the current turn. */
export const getRetryEnvelope = (): StorageValue<unknown> | null => latestEnvelope

/** Records the envelope a running write is attempting; refused writes never call it. */
export const setRetryEnvelope = (value: StorageValue<unknown>): void => {
  latestEnvelope = value
}

/**
 * Cache raw bytes for the synchronous quarantine path.
 *
 * A refused record has no value but DOES have bytes worth preserving — the
 * refusal path reads them back to quarantine them. Dropping `raw` whenever the
 * value is null would silently lose the only copy this page could offer.
 */
export const cacheRawEnvelope = (value: StorageValue<unknown> | null, raw: string | null): void => {
  hasCachedEnvelope = value !== null
  cachedRaw = raw ?? (value === null ? null : JSON.stringify(value))
}

/** Last-read canonical envelope bytes, for quarantine without a second read. */
export const getCanonicalRawEnvelope = (): string | null => cachedRaw

/** Whether hydration read a canonical or legacy envelope for this page. */
export const hasCanonicalStoredEnvelope = (): boolean => hasCachedEnvelope

/** Clears the routing state (adapter test reset). */
export const resetWriteRoutingForTests = (): void => {
  preferLegacy = false
  latestEnvelope = null
  lockedWriteWarned = false
  unlockWriteWarned = false
  leaseDeniedWarned = false
  cachedRaw = null
  hasCachedEnvelope = false
}
