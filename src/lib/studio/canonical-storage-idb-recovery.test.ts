import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  CANONICAL_DB_NAME,
  CANONICAL_DB_VERSION,
  CANONICAL_OBJECT_STORE,
  CANONICAL_RECORD_KEY,
  openCanonicalDatabase,
  closeCanonicalDatabase,
  deleteCanonicalDatabase,
  writeIndexedEnvelope,
  readIndexedEnvelope,
  deleteIndexedEnvelope,
} from './canonical-storage-idb'

/**
 * Tests for transient IndexedDB open failure recovery (#1454).
 *
 * The bug: `openCanonicalDatabase()` caches a single module-level `dbPromise`.
 * When `request.onerror` or `request.onblocked` fires, the promise rejects but
 * `dbPromise` still holds the rejected promise. Only `onversionchange` clears
 * it. Every subsequent call reuses the rejection forever.
 *
 * These tests prove fail-first: they fail against the unfixed code and pass
 * after the fix lands.
 */

/** A controllable mock IDBOpenDBRequest. */
interface MockOpenRequest {
  result: IDBDatabase | undefined
  error: Error | null
  onupgradeneeded: ((event: unknown) => void) | null
  onsuccess: ((event: unknown) => void) | null
  onerror: ((event: unknown) => void) | null
  onblocked: ((event: unknown) => void) | null
  fireSuccess: (db: IDBDatabase) => void
  fireError: (error: Error) => void
  fireBlocked: () => void
}

function createMockOpenRequest(): MockOpenRequest {
  const req: MockOpenRequest = {
    result: undefined,
    error: null,
    onupgradeneeded: null,
    onsuccess: null,
    onerror: null,
    onblocked: null,
    fireSuccess(db: IDBDatabase) {
      req.result = db
      if (req.onupgradeneeded) req.onupgradeneeded({ target: req })
      if (req.onsuccess) req.onsuccess({ target: req })
    },
    fireError(error: Error) {
      req.error = error
      if (req.onerror) req.onerror({ target: req })
    },
    fireBlocked() {
      if (req.onblocked) req.onblocked({ target: req })
    },
  }
  return req
}

/** Creates a minimal mock IDBDatabase. */
function createMockDatabase(): IDBDatabase {
  return {
    name: CANONICAL_DB_NAME,
    version: CANONICAL_DB_VERSION,
    objectStoreNames: {
      contains: (name: string) =>
        name === CANONICAL_OBJECT_STORE || name === 'revisions',
      length: 2,
      item: () => null,
      *[Symbol.iterator]() {
        yield CANONICAL_OBJECT_STORE
        yield 'revisions'
      },
    } as unknown as DOMStringList,
    createObjectStore: vi.fn(),
    transaction: vi.fn(),
    close: vi.fn(),
    onversionchange: null,
  } as unknown as IDBDatabase
}

describe('canonical-storage-idb — transient open failure recovery (#1454)', () => {
  let openSpy: ReturnType<typeof vi.spyOn>
  let mockRequests: MockOpenRequest[]

  beforeEach(async () => {
    await deleteCanonicalDatabase().catch(() => undefined)
    mockRequests = []
    openSpy = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const req = createMockOpenRequest()
      mockRequests.push(req)
      return req as unknown as IDBOpenDBRequest
    })
  })

  afterEach(async () => {
    openSpy.mockRestore()
    await closeCanonicalDatabase().catch(() => undefined)
    await deleteCanonicalDatabase().catch(() => undefined)
  })

  describe('BUG REPRODUCTION: rejected promise is reused', () => {
    it('FAILS PRE-FIX: after onerror, next open() call reuses the rejected promise', async () => {
      // First call: simulate a transient error
      const firstPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(1)
      mockRequests[0].fireError(new Error('Transient open failure'))

      // The first call should reject
      await expect(firstPromise).rejects.toThrow('Transient open failure')

      // Second call: should start a NEW attempt, not reuse the rejected promise.
      // PRE-FIX: this returns the same rejected promise → test fails here.
      // POST-FIX: this creates a new request → mockRequests has 2 entries.
      const secondPromise = openCanonicalDatabase()

      // This is the key assertion: a new attempt must create a new request.
      // Pre-fix, mockRequests.length stays 1 (cached rejected promise returned).
      expect(mockRequests).toHaveLength(2)

      // Complete the second attempt successfully
      const mockDb = createMockDatabase()
      mockRequests[1].fireSuccess(mockDb)

      const db = await secondPromise
      expect(db).toBe(mockDb)
    })

    it('FAILS PRE-FIX: after onblocked, next open() call reuses the rejected promise', async () => {
      // First call: simulate blocked (another tab holds an old version)
      const firstPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(1)
      mockRequests[0].fireBlocked()

      await expect(firstPromise).rejects.toThrow('blocked')

      // Second call: should start a NEW attempt
      const secondPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(2)

      const mockDb = createMockDatabase()
      mockRequests[1].fireSuccess(mockDb)

      const db = await secondPromise
      expect(db).toBe(mockDb)
    })
  })

  describe('Superseded attempt handling', () => {
    it('late onsuccess from superseded attempt does not resolve current attempt', async () => {
      // Start first attempt
      const firstPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(1)

      // First attempt errors → should clear the cached attempt
      mockRequests[0].fireError(new Error('first attempt failed'))
      await expect(firstPromise).rejects.toThrow('first attempt failed')

      // Start second attempt
      const secondPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(2)

      // Now fire a LATE success on the first (superseded) request.
      // This must NOT resolve the second promise or corrupt state.
      const staleDb = createMockDatabase()
      mockRequests[0].fireSuccess(staleDb)

      // The second attempt is still pending; complete it normally
      const freshDb = createMockDatabase()
      mockRequests[1].fireSuccess(freshDb)

      const db = await secondPromise
      expect(db).toBe(freshDb)
      // The stale database should have been closed
      expect(staleDb.close).toHaveBeenCalled()
    })

    it('late onerror from superseded attempt does not clear current healthy attempt', async () => {
      // Start first attempt, let it succeed
      const firstPromise = openCanonicalDatabase()
      const firstDb = createMockDatabase()
      mockRequests[0].fireSuccess(firstDb)
      await firstPromise

      // Simulate versionchange → clears the cached attempt and closes the db
      if (firstDb.onversionchange) {
        firstDb.onversionchange({} as IDBVersionChangeEvent)
      }
      expect(firstDb.close).toHaveBeenCalled()

      // Start second attempt (new generation after versionchange)
      const secondPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(2)

      // Second attempt succeeds
      const secondDb = createMockDatabase()
      mockRequests[1].fireSuccess(secondDb)
      const db = await secondPromise
      expect(db).toBe(secondDb)

      // Now a THIRD call should reuse the healthy cached promise (no new request)
      const thirdPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(2) // No new request — cached resolved promise
      const thirdDb = await thirdPromise
      expect(thirdDb).toBe(secondDb)

      // A late error on the FIRST (superseded) request must not clear the
      // current healthy attempt.
      mockRequests[0].fireError(new Error('late error from superseded attempt'))

      // Fourth call should still reuse the healthy cached promise
      const fourthPromise = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(2) // Still no new request
      const fourthDb = await fourthPromise
      expect(fourthDb).toBe(secondDb)
    })
  })

  describe('Single-flight while pending', () => {
    it('concurrent calls while pending share the same promise', async () => {
      const p1 = openCanonicalDatabase()
      const p2 = openCanonicalDatabase()
      const p3 = openCanonicalDatabase()

      // Only one request should have been created
      expect(mockRequests).toHaveLength(1)

      const mockDb = createMockDatabase()
      mockRequests[0].fireSuccess(mockDb)

      const [db1, db2, db3] = await Promise.all([p1, p2, p3])
      expect(db1).toBe(mockDb)
      expect(db2).toBe(mockDb)
      expect(db3).toBe(mockDb)
    })

    it('after success, subsequent calls reuse the resolved promise', async () => {
      const p1 = openCanonicalDatabase()
      const mockDb = createMockDatabase()
      mockRequests[0].fireSuccess(mockDb)
      await p1

      // These should all reuse the cached resolved promise
      const p2 = openCanonicalDatabase()
      const p3 = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(1)

      expect(await p2).toBe(mockDb)
      expect(await p3).toBe(mockDb)
    })
  })

  describe('onversionchange handling', () => {
    it('clears the cached attempt on versionchange', async () => {
      const p1 = openCanonicalDatabase()
      const mockDb = createMockDatabase()
      mockRequests[0].fireSuccess(mockDb)
      await p1

      // Trigger versionchange (e.g., another tab wants to upgrade)
      if (mockDb.onversionchange) {
        mockDb.onversionchange({} as IDBVersionChangeEvent)
      }
      expect(mockDb.close).toHaveBeenCalled()

      // Next call should create a new attempt
      const p2 = openCanonicalDatabase()
      expect(mockRequests).toHaveLength(2)

      const newDb = createMockDatabase()
      mockRequests[1].fireSuccess(newDb)
      expect(await p2).toBe(newDb)
    })
  })

  describe('IndexedDB unavailable', () => {
    it('rejects when indexedDB is undefined and allows retry when it becomes available', async () => {
      // This test needs to run without the open spy
      openSpy.mockRestore()

      const originalIDB = globalThis.indexedDB
      // @ts-expect-error — simulating unavailable IndexedDB
      delete globalThis.indexedDB

      try {
        const p1 = openCanonicalDatabase()
        await expect(p1).rejects.toThrow('IndexedDB is not available')

        // Restore indexedDB
        globalThis.indexedDB = originalIDB

        // Retry should now work (creates a new attempt)
        const p2 = openCanonicalDatabase()
        // With real fake-indexeddb, this should succeed
        const db = await p2
        expect(db).toBeDefined()
        expect(db.name).toBe(CANONICAL_DB_NAME)
      } finally {
        globalThis.indexedDB = originalIDB
      }
    })
  })

  describe('Existing behavior preserved', () => {
    beforeEach(() => {
      openSpy.mockRestore()
    })

    it('exposes stable database constants', () => {
      expect(CANONICAL_DB_NAME).toBe('dks-canonical')
      expect(CANONICAL_DB_VERSION).toBe(2)
      expect(CANONICAL_OBJECT_STORE).toBe('state')
      expect(CANONICAL_RECORD_KEY).toBe('studio-corpus')
    })

    it('writes and reads back an envelope', async () => {
      await writeIndexedEnvelope({ state: { entities: [] }, version: 2 })
      const read = await readIndexedEnvelope()
      expect(read).not.toBeNull()
    })

    it('returns null when nothing is stored', async () => {
      await deleteIndexedEnvelope().catch(() => undefined)
      const read = await readIndexedEnvelope()
      expect(read).toBeNull()
    })

    it('deletes the envelope', async () => {
      await writeIndexedEnvelope({ state: {}, version: 2 })
      await deleteIndexedEnvelope()
      expect(await readIndexedEnvelope()).toBeNull()
    })
  })
})
