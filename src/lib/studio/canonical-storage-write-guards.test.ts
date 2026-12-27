import { describe, it, expect, vi, beforeEach } from 'vitest'

/** Mutable fixtures controlled by the module mocks below. */
const fixtures = vi.hoisted(() => ({
  syncBlocked: false,
  hydrationRefusal: null as string | null,
  encryptionEnabled: false,
  hasSessionKey: false,
  unlockInFlight: false,
  leaseStatus: 'not-required' as 'not-required' | 'acquiring' | 'held' | 'denied' | 'degraded',
  statusSets: [] as Array<{ status: string; reason?: string }>,
  leaseDeniedWarned: false,
  markLeaseDeniedWarned: vi.fn(() => {
    fixtures.leaseDeniedWarned = true
  }),
}))

vi.mock('./hydration-guard', () => ({
  isSyncBlocked: () => fixtures.syncBlocked,
  getHydrationWriteRefusal: () => fixtures.hydrationRefusal,
}))

vi.mock('./at-rest-session', () => ({
  isAtRestEncryptionEnabled: () => fixtures.encryptionEnabled,
  hasAtRestSessionKey: () => fixtures.hasSessionKey,
  isAtRestUnlockInFlight: () => fixtures.unlockInFlight,
}))

vi.mock('./writer-lease-session', () => ({
  getWriterLeaseStatus: () => fixtures.leaseStatus,
}))

vi.mock('./canonical-storage-status', () => ({
  setStatus: (status: string, reason?: string) => {
    fixtures.statusSets.push({ status, reason })
  },
}))

vi.mock('./canonical-storage-write-routing', () => ({
  wasLockedWriteWarned: () => false,
  markLockedWriteWarned: vi.fn(),
  wasUnlockWriteWarned: () => false,
  markUnlockWriteWarned: vi.fn(),
  wasLeaseDeniedWarned: () => fixtures.leaseDeniedWarned,
  markLeaseDeniedWarned: fixtures.markLeaseDeniedWarned,
}))

import { checkWriteEligibility } from './canonical-storage-write-guards'

describe('checkWriteEligibility', () => {
  beforeEach(() => {
    fixtures.syncBlocked = false
    fixtures.hydrationRefusal = null
    fixtures.encryptionEnabled = false
    fixtures.hasSessionKey = false
    fixtures.unlockInFlight = false
    fixtures.leaseStatus = 'not-required'
    fixtures.statusSets = []
    fixtures.leaseDeniedWarned = false
    fixtures.markLeaseDeniedWarned.mockClear()
  })

  // --- Existing guards (extraction verification) ---

  it('allows writes when every guard passes (encryption off)', () => {
    expect(checkWriteEligibility()).toBeNull()
  })

  it('refuses when sync is blocked (hydration refusal)', () => {
    fixtures.syncBlocked = true
    const result = checkWriteEligibility()
    expect(result).not.toBeNull()
    expect(result?.ok).toBe(false)
    expect(result?.error).toContain('could not be loaded')
  })

  it('refuses when hydration write refusal is set (Plan 272)', () => {
    fixtures.hydrationRefusal = 'seed state must not overwrite'
    const result = checkWriteEligibility()
    expect(result).not.toBeNull()
    expect(result?.error).toBe('seed state must not overwrite')
  })

  it('refuses when the encrypted workspace is locked (no session key)', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = false
    const result = checkWriteEligibility()
    expect(result).not.toBeNull()
    expect(result?.error).toBe('the encrypted workspace is locked')
  })

  it('refuses when an unlock is in flight', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = true
    fixtures.unlockInFlight = true
    const result = checkWriteEligibility()
    expect(result).not.toBeNull()
    expect(result?.error).toContain('still being reloaded')
  })

  // --- Writer lease gate (#1453 PR 3) ---

  it('refuses writes when the writer lease is denied (secondary tab)', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = true
    fixtures.leaseStatus = 'denied'
    const result = checkWriteEligibility()
    expect(result).not.toBeNull()
    expect(result?.ok).toBe(false)
    expect(result?.error).toBe('another tab holds the encrypted-workspace writer lease')
    expect(fixtures.statusSets).toContainEqual({
      status: 'locked',
      reason: 'another tab holds the encrypted-workspace writer lease',
    })
  })

  it('refuses writes when the writer lease is still acquiring', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = true
    fixtures.leaseStatus = 'acquiring'
    const result = checkWriteEligibility()
    expect(result).not.toBeNull()
    expect(result?.error).toBe('the writer lease is being acquired')
  })

  it('allows writes when this tab holds the writer lease', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = true
    fixtures.leaseStatus = 'held'
    expect(checkWriteEligibility()).toBeNull()
  })

  it('allows writes in degraded mode (Web Locks unavailable)', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = true
    fixtures.leaseStatus = 'degraded'
    expect(checkWriteEligibility()).toBeNull()
  })

  it('skips the lease gate entirely when encryption is off', () => {
    fixtures.encryptionEnabled = false
    // Even a denied lease status must not block unencrypted writes —
    // cross-tab plaintext sync handles coordination.
    fixtures.leaseStatus = 'denied'
    expect(checkWriteEligibility()).toBeNull()
  })

  it('logs the lease-denied warning only once per denial (PR Lens review)', () => {
    fixtures.encryptionEnabled = true
    fixtures.hasSessionKey = true
    fixtures.leaseStatus = 'denied'
    fixtures.markLeaseDeniedWarned.mockClear()

    // First denied write: the latch is unset, so the warning fires.
    checkWriteEligibility()
    expect(fixtures.markLeaseDeniedWarned).toHaveBeenCalledTimes(1)

    // Second denied write: the latch is now set (the mock sets it), so
    // markLeaseDeniedWarned must NOT be called again.
    checkWriteEligibility()
    expect(fixtures.markLeaseDeniedWarned).toHaveBeenCalledTimes(1)
  })
})
