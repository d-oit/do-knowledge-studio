/**
 * Canonical-write eligibility guards (#1453 PR 3, Plan 283).
 *
 * Extracted from `launchCanonicalWrite` in `canonical-storage-write.ts` so
 * both modules stay within the file-size budget. This module owns every
 * pre-write eligibility check, in order:
 *
 * 1. Sync blocked (hydration refusal — the stored library could not load)
 * 2. Hydration write refusal (Plan 272 — seed state must not overwrite)
 * 3. Encrypted workspace locked (no session key installed)
 * 4. Unlock in flight (key installed but corpus not yet rehydrated)
 * 5. Writer lease denied (another tab holds the lease — #1453 PR 3)
 * 6. Writer lease acquiring (acquisition pending — refuse conservatively)
 *
 * Each guard applies its own side-effects (status updates, warning latches)
 * before returning a refused result. `checkWriteEligibility()` returns null
 * when every guard passes and the write may proceed.
 *
 * The extraction is behavior-preserving: guards moved verbatim from
 * `launchCanonicalWrite`, same order, same side-effects. The only new logic
 * is guards 5–6 (the writer lease gate).
 */
import { getHydrationWriteRefusal, isSyncBlocked } from './hydration-guard'
import {
  hasAtRestSessionKey,
  isAtRestEncryptionEnabled,
  isAtRestUnlockInFlight,
} from './at-rest-session'
import { getWriterLeaseStatus } from './writer-lease-session'
import { setStatus } from './canonical-storage-status'
import {
  markLeaseDeniedWarned,
  markLockedWriteWarned,
  markUnlockWriteWarned,
  wasLeaseDeniedWarned,
  wasLockedWriteWarned,
  wasUnlockWriteWarned,
} from './canonical-storage-write-routing'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for canonical-storage write-guard logs. */
const log = logger.child({ area: 'store' })

/** Outcome of one canonical persistence attempt (mirrors the write module). */
export interface CanonicalWriteResult {
  /** Whether the envelope reached storage at all. */
  ok: boolean
  /** Whether a read-back proved the stored record matches what was written. */
  verified: boolean
  /** Human-readable failure reason, or null on success. */
  error: string | null
}

/** Builds a refused write result with the given error message. */
const refused = (error: string): CanonicalWriteResult => ({
  ok: false,
  verified: false,
  error,
})

/**
 * Checks every pre-write eligibility guard in order. Returns null when the
 * write may proceed, or a refused result with side-effects already applied.
 *
 * The writer lease guards (5–6) only apply when encryption is enabled — when
 * encryption is off there is no lease and cross-tab plaintext sync handles
 * coordination through the existing merge/tombstone mechanism.
 */
export const checkWriteEligibility = (): CanonicalWriteResult | null => {
  // Guard 1: sync blocked — the stored library could not be loaded, so the
  // temporary in-memory workspace must never be persisted.
  if (isSyncBlocked()) {
    log.warn(
      'Studio is not saving: your stored library could not be loaded, so the ' +
        'temporary workspace is left in memory only.',
    )
    return refused(
      'the workspace is not saving because the stored library could not be loaded',
    )
  }

  // Guard 2: hydration write refusal — persist hydration has not installed
  // the stored corpus yet; seed-state writes must not overwrite it (Plan 272).
  const hydrationError = getHydrationWriteRefusal()
  if (hydrationError !== null) {
    return refused(hydrationError)
  }

  const encrypted = isAtRestEncryptionEnabled()

  // Guard 3: encrypted workspace locked — no session key means no way to
  // encrypt the envelope. The encrypted library on disk is untouched.
  if (encrypted && !hasAtRestSessionKey()) {
    if (!wasLockedWriteWarned()) {
      log.warn(
        'Studio is not saving: the encrypted workspace is locked, so this ' +
          'session holds no key. Unlock it to save changes; the encrypted ' +
          'library on disk is untouched.',
      )
      markLockedWriteWarned()
    }
    setStatus('locked', 'the encrypted workspace is locked')
    return refused('the encrypted workspace is locked')
  }

  // Guard 4: unlock in flight — the key is installed but the corpus has not
  // been rehydrated yet. Persisting now would encrypt the locked (empty)
  // workspace over the real encrypted library.
  if (encrypted && isAtRestUnlockInFlight()) {
    if (!wasUnlockWriteWarned()) {
      log.warn('Studio is not saving: the encrypted library is still being reloaded after unlock')
      markUnlockWriteWarned()
    }
    setStatus('locked', 'the encrypted library is still being reloaded')
    return refused('the encrypted library is still being reloaded after unlock')
  }

  // Guards 5–6: writer lease gate (#1453 PR 3). Only applies when encryption
  // is enabled — without encryption, cross-tab plaintext sync coordinates
  // through the existing merge/tombstone mechanism and no lease is needed.
  if (encrypted) {
    const leaseStatus = getWriterLeaseStatus()

    // Guard 5: another tab holds the writer lease — this tab is read-only.
    if (leaseStatus === 'denied') {
      if (!wasLeaseDeniedWarned()) {
        log.warn(
          'Studio is not saving: another tab holds the encrypted-workspace ' +
            'writer lease. This tab is read-only until the lease is released (#1453).',
        )
        markLeaseDeniedWarned()
      }
      setStatus('locked', 'another tab holds the encrypted-workspace writer lease')
      return refused('another tab holds the encrypted-workspace writer lease')
    }

    // Guard 6: lease acquisition in flight — refuse conservatively. The
    // user's next action retries after the lease settles.
    if (leaseStatus === 'acquiring') {
      setStatus('locked', 'the writer lease is being acquired')
      return refused('the writer lease is being acquired')
    }

    // 'held' and 'degraded' allow the write. 'degraded' means Web Locks are
    // unavailable — the lease module already logged a loud warning and the
    // UI banner (PR 4) surfaces it. 'not-required' should not occur when
    // encrypted (the session binding sets it), but allow conservatively:
    // guards 3–4 above already handled lock/unlock state.
  }

  return null
}
