/**
 * At-rest encryption flag and in-memory corpus-key session (ADR 048).
 *
 * Three pieces of state live here, and only two of them are durable:
 *
 * - The enable flag (`dks-at-rest-encryption`), default-off. Absent,
 *   unreadable, or any value other than `'1'` means encryption is off.
 * - The corpus salt (`dks-at-rest-salt`), base64 bytes. A salt is not a secret:
 *   it exists so the same passphrase derives the same key on every reload. It
 *   is public input to PBKDF2, never the key.
 * - The derived key, which is module memory only. It is never written to
 *   localStorage, sessionStorage, IndexedDB, or the logger, so a reload locks
 *   the workspace.
 *
 * Locking drops the key and notifies subscribers. Nothing here imports the
 * store or the persistence adapter, so both can depend on it without a cycle.
 */

import { logger } from '@/lib/logging/logger'
import { AT_REST_SALT_BYTES, createAtRestSalt, deriveAtRestKey } from './at-rest-crypto'

/** Subsystem tag for at-rest logs. */
const log = logger.child({ area: 'store' })

/** localStorage key holding the off-by-default at-rest encryption flag. */
export const AT_REST_ENCRYPTION_FLAG_KEY = 'dks-at-rest-encryption'
/** localStorage key holding a cross-tab encryption migration marker. */
export const AT_REST_MIGRATION_KEY = 'dks-at-rest-migration'
/** localStorage key holding the public corpus salt. Never holds key material. */
export const AT_REST_SALT_KEY = 'dks-at-rest-salt'

/** The only enabling value; everything else is off. */
const FLAG_ENABLED_VALUE = '1'
/** Exclusive Web Lock serializing encryption migrations across tabs. */
const MIGRATION_LOCK_NAME = 'dks-at-rest-encryption'

/** Whether the workspace is plain, migrating, encrypted-and-open, or locked. */
export type AtRestSessionStatus = 'off' | 'transitioning' | 'locked' | 'unlocked'

let sessionKey: CryptoKey | null = null
let sessionSalt: Uint8Array | null = null
let migrationOwnerToken: string | null = null
/** True between unlock-key install and verified rehydration (see setter). */
let unlockInFlight = false
/** Warned once that Web Locks are missing and the shared write lock is off. */
let writeLockDegradedWarned = false
const sessionListeners = new Set<() => void>()

/** Notifies every listener; a throwing listener cannot stop the others. */
const notifySession = (): void => {
  for (const listener of sessionListeners) {
    try {
      listener()
    } catch (error) {
      log.error('At-rest session listener failed', { error })
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (
      event.key === null ||
      event.key === AT_REST_ENCRYPTION_FLAG_KEY ||
      event.key === AT_REST_MIGRATION_KEY ||
      event.key === AT_REST_SALT_KEY
    ) {
      notifySession()
    }
  })
}

/** Serializes enable/resume operations across same-origin tabs. */
export const withAtRestMigrationLock = <T>(operation: () => Promise<T>): Promise<T> => {
  if (typeof navigator === 'undefined' || navigator.locks === undefined) {
    return Promise.reject(new Error('This browser cannot safely coordinate encryption across tabs.'))
  }
  return navigator.locks.request(MIGRATION_LOCK_NAME, { mode: 'exclusive' }, () => operation())
}

/**
 * Compares a stored marker with an expected token without short-circuiting on
 * the first differing character. Same-origin storage has no remote timing
 * oracle for this value, but the marker gates encryption-state decisions, so
 * the comparison is written to not leak the match position by timing.
 */
const markersMatch = (stored: string | null, expected: string): boolean => {
  if (stored === null || stored.length !== expected.length) return false
  let mismatch = 0
  for (let index = 0; index < stored.length; index += 1) {
    mismatch |= stored.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return mismatch === 0
}

/** Starts a recoverable migration state and marks this tab as its owner. */
export const beginAtRestMigration = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    const token = window.crypto.randomUUID()
    window.localStorage.setItem(AT_REST_MIGRATION_KEY, token)
    if (!markersMatch(window.localStorage.getItem(AT_REST_MIGRATION_KEY), token)) return false
    migrationOwnerToken = token
    notifySession()
    return true
  } catch (error) {
    log.error('At-rest migration marker could not be written', { error })
    return false
  }
}

/** Holds a shared Web Lock so normal writes cannot race an exclusive migration. */
export const withAtRestWriteLock = <T>(operation: () => Promise<T>): Promise<T> => {
  if (isAtRestMigrationOwner()) return operation()
  if (typeof navigator === 'undefined' || navigator.locks === undefined) {
    // Unlike the exclusive migration lock (which refuses), a degraded write
    // lock still leaves encryption state correct; say so once per session.
    if (!writeLockDegradedWarned) {
      writeLockDegradedWarned = true
      log.warn(
        'Web Locks are unavailable: encryption migrations in other tabs are not ' +
          'serialized against writes in this tab.',
      )
    }
    return operation()
  }
  return navigator.locks.request(MIGRATION_LOCK_NAME, { mode: 'shared' }, () => operation())
}

/** Ends ownership, optionally retaining a marker for a safe retry after failure. */
export const endAtRestMigration = (clearMarker = true): boolean => {
  const token = migrationOwnerToken
  migrationOwnerToken = null
  if (!clearMarker) {
    notifySession()
    return token !== null
  }
  let cleared = false
  try {
    if (
      token !== null &&
      typeof window !== 'undefined' &&
      window.localStorage.getItem(AT_REST_MIGRATION_KEY) === token
    ) {
      window.localStorage.removeItem(AT_REST_MIGRATION_KEY)
      cleared = window.localStorage.getItem(AT_REST_MIGRATION_KEY) === null
    }
  } catch (error) {
    log.error('At-rest migration marker could not be cleared', { error })
  }
  notifySession()
  return cleared
}

/**
 * Reads the marker. An unreadable marker means "no migration": a flag that
 * cannot be read must not switch on the encrypted code path (same contract as
 * `isAtRestEncryptionFlagSet`), or total-storage outages would take the
 * locked-workspace path instead of the honest unreadable-storage refusal that
 * fails closed with `preserved: false`. A tab that cannot read storage cannot
 * coordinate anyway; enable/resume still fail closed at write time because
 * `beginAtRestMigration` refuses when the marker cannot be written back.
 */
export const isAtRestMigrationActive = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(AT_REST_MIGRATION_KEY) !== null
  } catch (error) {
    log.warn('At-rest migration marker could not be read; treating migration as inactive', {
      error,
    })
    return false
  }
}

/** Whether this tab owns the currently persisted migration marker. */
export const isAtRestMigrationOwner = (): boolean => {
  if (migrationOwnerToken === null || typeof window === 'undefined') return false
  try {
    return markersMatch(window.localStorage.getItem(AT_REST_MIGRATION_KEY), migrationOwnerToken)
  } catch {
    return false
  }
}

/** Whether a write may proceed while a migration marker is present. */
export const canWriteAtRestDuringMigration = (): boolean =>
  !isAtRestMigrationActive() || isAtRestMigrationOwner()

/** Reads the committed encryption flag, excluding an in-progress marker. */
export const isAtRestEncryptionFlagSet = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(AT_REST_ENCRYPTION_FLAG_KEY) === FLAG_ENABLED_VALUE
  } catch (error) {
    log.warn('At-rest encryption flag could not be read; treating it as off', { error })
    return false
  }
}

/** Encryption is considered active while a migration is pending or running. */
export const isAtRestEncryptionEnabled = (): boolean =>
  isAtRestEncryptionFlagSet() || isAtRestMigrationActive()

/** Subscribes to lock/unlock/flag changes; returns an unsubscribe function. */
export const subscribeToAtRestSession = (listener: () => void): (() => void) => {
  sessionListeners.add(listener)
  return () => {
    sessionListeners.delete(listener)
  }
}

/**
 * Sets the flag. Returns whether the write landed: the caller is mid-migration
 * and must not report success when the next reload would come up plaintext.
 */
export const setAtRestEncryptionEnabled = (enabled: boolean): boolean => {
  if (typeof window === 'undefined') return false
  try {
    if (enabled) {
      window.localStorage.setItem(AT_REST_ENCRYPTION_FLAG_KEY, FLAG_ENABLED_VALUE)
    } else {
      window.localStorage.removeItem(AT_REST_ENCRYPTION_FLAG_KEY)
    }
    notifySession()
    return true
  } catch (error) {
    log.error('At-rest encryption flag could not be written', { error })
    return false
  }
}

/** Encodes bytes as base64 without Buffer (browser + jsdom). */
const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Decodes base64 into bytes; throws on malformed input. */
const fromBase64 = (value: string): Uint8Array => {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/**
 * Reads the public corpus salt, or null when absent or malformed.
 *
 * A wrong-length salt is treated as absent: deriving from it would produce a
 * key that cannot open the corpus, and guessing is worse than refusing.
 */
export const readAtRestSalt = (): Uint8Array | null => {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(AT_REST_SALT_KEY)
    if (raw === null) return null
    const salt = fromBase64(raw)
    if (salt.length !== AT_REST_SALT_BYTES) {
      log.warn('At-rest corpus salt has an unexpected length; ignoring it')
      return null
    }
    return salt
  } catch (error) {
    log.warn('At-rest corpus salt could not be read', { error })
    return null
  }
}

/** Persists the public corpus salt. Returns whether the write landed. */
export const writeAtRestSalt = (salt: Uint8Array): boolean => {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage.setItem(AT_REST_SALT_KEY, toBase64(salt))
    return true
  } catch (error) {
    log.error('At-rest corpus salt could not be written', { error })
    return false
  }
}

/** Removes the corpus salt; only correct once the corpus is plaintext again. */
export const clearAtRestSalt = (): void => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(AT_REST_SALT_KEY)
  } catch (error) {
    log.warn('At-rest corpus salt could not be removed', { error })
  }
}

/**
 * Installs an already-derived key (and its public salt) for this session.
 *
 * Used by the enable flow, which derives the key from a fresh salt before any
 * envelope exists.
 */
export const installAtRestSessionKey = (key: CryptoKey, salt: Uint8Array): void => {
  sessionKey = key
  sessionSalt = salt
  notifySession()
}

/**
 * Derives and holds the corpus key for this session.
 *
 * @param passphrase - Never persisted or logged.
 * @param salt - The corpus salt; the persisted one is used when omitted, and a
 *   fresh one is generated (memory only, never written back) when none exists yet.
 */
export const unlockAtRestSession = async (
  passphrase: string,
  salt?: Uint8Array,
): Promise<void> => {
  const resolved = salt ?? readAtRestSalt() ?? createAtRestSalt()
  const key = await deriveAtRestKey(passphrase, resolved)
  installAtRestSessionKey(key, resolved)
}

/** Drops the session key. The next unlock must re-derive it. */
export const lockAtRestSession = (): void => {
  sessionKey = null
  sessionSalt = null
  notifySession()
}

/** Whether an unlocked corpus key exists in memory. */
export const hasAtRestSessionKey = (): boolean => sessionKey !== null

/** The in-memory key, or null when locked. */
export const getAtRestSessionKey = (): CryptoKey | null => sessionKey

/** The in-memory corpus salt, or null when locked. */
export const getAtRestSessionSalt = (): Uint8Array | null => sessionSalt

/**
 * Marks the window between installing an unlock key and finishing rehydrate.
 *
 * While set, canonical writes are refused: the live store still holds the
 * locked (empty) workspace, and persisting it as ciphertext would overwrite
 * the real encrypted library before it has been reloaded.
 */
export const setAtRestUnlockInFlight = (inFlight: boolean): void => {
  unlockInFlight = inFlight
}

/** Whether an unlock is between key install and verified rehydration. */
export const isAtRestUnlockInFlight = (): boolean => unlockInFlight

/** The session's encryption state, for the UI and the lock gate. */
export const getAtRestSessionStatus = (): AtRestSessionStatus => {
  if (isAtRestMigrationActive()) return 'transitioning'
  if (!isAtRestEncryptionFlagSet()) return 'off'
  return sessionKey === null ? 'locked' : 'unlocked'
}
