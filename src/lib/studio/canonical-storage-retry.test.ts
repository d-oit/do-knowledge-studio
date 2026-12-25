import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { retryCanonicalStorageOpen } from './canonical-storage-retry'
import {
  recordHydrationRefusal,
  clearHydrationRefusalForVerifiedRecovery,
  getHydrationRefusal,
} from './hydration-guard'
import {
  writeIndexedEnvelope,
  deleteCanonicalDatabase,
  closeCanonicalDatabase,
} from './canonical-storage-idb'
import { writeMetadata, CANONICAL_META_KEY } from './canonical-storage-meta'

// Mock the store to avoid side effects from store creation (persist hydration,
// write gates) interfering with the low-level IndexedDB operations in tests.
vi.mock('./store', () => ({
  useStudioStore: {
    persist: {
      rehydrate: vi.fn(() => Promise.resolve()),
    },
    getState: vi.fn(() => ({ entities: [] })),
  },
}))

/**
 * Tests for the canonical storage retry orchestration (#1454).
 *
 * These verify the retry entry point that backs the "Retry loading library"
 * button in the quarantine banner. The low-level open-retry behavior is
 * covered in canonical-storage-idb-recovery.test.ts.
 */

describe('canonical-storage-retry', () => {
  beforeEach(async () => {
    await deleteCanonicalDatabase().catch(() => undefined)
    localStorage.removeItem(CANONICAL_META_KEY)
    clearHydrationRefusalForVerifiedRecovery()
    localStorage.clear()
  })

  afterEach(async () => {
    await closeCanonicalDatabase().catch(() => undefined)
    await deleteCanonicalDatabase().catch(() => undefined)
    localStorage.removeItem(CANONICAL_META_KEY)
    clearHydrationRefusalForVerifiedRecovery()
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('returns error when no hydration refusal is active', async () => {
    const result = await retryCanonicalStorageOpen()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('No hydration refusal')
  })

  it('returns error when the open still fails after retry', async () => {
    recordHydrationRefusal('storage unreadable', null, false)

    // Make indexedDB unavailable to simulate a persistent open failure
    const originalIDB = globalThis.indexedDB
    // @ts-expect-error — simulating unavailable IndexedDB
    delete globalThis.indexedDB

    try {
      const result = await retryCanonicalStorageOpen()
      expect(result.ok).toBe(false)
      expect(result.error).toContain('not available')

      // The refusal latch must stay in place on failure
      expect(getHydrationRefusal()).not.toBeNull()
    } finally {
      globalThis.indexedDB = originalIDB
    }
  })

  it('succeeds for a genuinely empty workspace (first run, no metadata)', async () => {
    recordHydrationRefusal('storage unreadable', null, false)

    // No record, no metadata → first run. Retry should rehydrate and clear.
    const result = await retryCanonicalStorageOpen()
    expect(result.ok).toBe(true)
    expect(result.error).toBeNull()
    expect(getHydrationRefusal()).toBeNull()
  })

  it('refuses when metadata exists but the record is missing', async () => {
    recordHydrationRefusal('storage unreadable', null, false)

    // Write metadata but no record — simulates a data-loss scenario
    writeMetadata({ state: { entities: [] }, version: 2 })

    const result = await retryCanonicalStorageOpen()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('metadata exists')

    // The refusal latch must stay in place
    expect(getHydrationRefusal()).not.toBeNull()
  })

  it('succeeds when the record is readable and rehydrates correctly', async () => {
    // Write a valid envelope with zero entities (matches the mocked store)
    await writeIndexedEnvelope({
      state: { entities: [], claims: [] },
      version: 2,
    })
    writeMetadata({ state: { entities: [], claims: [] }, version: 2 })

    recordHydrationRefusal('storage unreadable', null, false)

    const result = await retryCanonicalStorageOpen()
    expect(result.ok).toBe(true)
    expect(result.error).toBeNull()
    expect(getHydrationRefusal()).toBeNull()
  })

  it('keeps the refusal when the record is corrupt', async () => {
    // Write a record that will fail decodeCanonicalRecord validation.
    // We write directly via the low-level API to bypass envelope validation.
    const { writeIndexedRawRecord } = await import('./canonical-storage-idb')
    await writeIndexedRawRecord({ invalid: 'shape', no: 'state or version' })
    writeMetadata({ state: {}, version: 2 })

    recordHydrationRefusal('storage unreadable', null, false)

    const result = await retryCanonicalStorageOpen()
    expect(result.ok).toBe(false)
    expect(getHydrationRefusal()).not.toBeNull()
  })
})
