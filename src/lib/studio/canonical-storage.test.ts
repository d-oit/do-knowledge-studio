import '@/test/fake-idb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import { STUDIO_STORAGE_KEY } from './hydration'
import {
  CANONICAL_META_KEY,
  CANONICAL_MIGRATION_BACKUP_KEY,
  canonicalStudioStorage,
  getCanonicalRawEnvelope,
  getCanonicalStorageStatus,
  hasCanonicalStoredEnvelope,
  persistCanonicalEnvelope,
  readCanonicalEnvelope,
  retryCanonicalPersist,
  resetCanonicalStorageForTests,
  whenCanonicalWriteSettles,
} from './canonical-storage'

/** Minimal valid persisted envelope used by the migration tests. */
const envelope = (overrides: Record<string, unknown> = {}) => ({
  state: {
    entities: [
      {
        id: 'canonical-entity',
        name: 'Canonical Entity',
        type: 'note',
        description: '',
        content: 'Stored in IndexedDB',
        tags: ['migrated'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        links: [],
      },
    ],
    claims: [],
    graph: { nodes: [], edges: [] },
    mindMap: { nodes: [], edges: [] },
    links: [],
    tags: [],
    ...overrides,
  },
  version: CURRENT_SCHEMA_VERSION,
})

const rawEnvelope = (overrides: Record<string, unknown> = {}) => JSON.stringify(envelope(overrides))

describe('canonical IndexedDB storage', () => {
  beforeEach(async () => {
    localStorage.clear()
    await resetCanonicalStorageForTests()
  })

  it('migrates a same-version legacy envelope atomically and removes only after verification', async () => {
    const raw = rawEnvelope()
    localStorage.setItem(STUDIO_STORAGE_KEY, raw)

    const loaded = await canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY)

    expect(loaded).toEqual(envelope())
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
    expect(await readCanonicalEnvelope()).toEqual(envelope())
    expect(getCanonicalRawEnvelope()).toBe(raw)
    expect(hasCanonicalStoredEnvelope()).toBe(true)
    expect(getCanonicalStorageStatus()).toEqual({ mode: 'indexeddb', reason: null })

    const metadata = JSON.parse(localStorage.getItem(CANONICAL_META_KEY) ?? 'null') as {
      entityCount: number
      claimCount: number
      storage: string
      schemaVersion: number
    } | null
    expect(metadata).toMatchObject({
      entityCount: 1,
      claimCount: 0,
      storage: 'indexeddb',
      schemaVersion: CURRENT_SCHEMA_VERSION,
    })
  })

  it('leaves a future-version envelope in localStorage for the store refusal path', async () => {
    const raw = rawEnvelope()
    const future = JSON.stringify({ ...JSON.parse(raw), version: CURRENT_SCHEMA_VERSION + 5 })
    localStorage.setItem(STUDIO_STORAGE_KEY, future)

    const loaded = await canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY)

    expect(loaded).toEqual({ ...envelope(), version: CURRENT_SCHEMA_VERSION + 5 })
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBe(future)
    expect(await readCanonicalEnvelope()).toBeNull()
  })

  it('rejects malformed legacy bytes without deleting them', async () => {
    const raw = '{not-json'
    localStorage.setItem(STUDIO_STORAGE_KEY, raw)

    await expect(canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY)).rejects.toThrow()
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBe(raw)
    expect(await readCanonicalEnvelope()).toBeNull()
  })

  it('falls back to legacy when the IndexedDB write fails, keeping the only copy', async () => {
    const raw = rawEnvelope()
    localStorage.setItem(STUDIO_STORAGE_KEY, raw)
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      const loaded = await canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY)

      expect(loaded).toEqual(envelope())
      expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBe(raw)
      expect(localStorage.getItem(CANONICAL_MIGRATION_BACKUP_KEY)).toBe(raw)
      expect(getCanonicalStorageStatus().mode).toBe('legacy-fallback')
      expect(await readCanonicalEnvelope()).toBeNull()
      expect(error).toHaveBeenCalled()
    } finally {
      put.mockRestore()
      error.mockRestore()
    }
  })

  it('keeps the previous canonical record when a later write fails', async () => {
    const first = envelope()
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, first)
    expect(await readCanonicalEnvelope()).toEqual(first)
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await canonicalStudioStorage.setItem(
        STUDIO_STORAGE_KEY,
        envelope({ entities: [] }),
      )
      expect(getCanonicalStorageStatus().mode).toBe('write-failed')
      expect(await readCanonicalEnvelope()).toEqual(first)
    } finally {
      put.mockRestore()
      error.mockRestore()
    }
  })

  it('keeps IndexedDB authoritative after one failed write and lands a later save there', async () => {
    // #1326: a transient failure must not latch the legacy key. Latching it
    // redirected every later save to plaintext localStorage while the older
    // IndexedDB record still won the next load — a whole session of edits
    // silently dropped.
    const first = envelope()
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, first)

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, envelope({ entities: [] }))
    expect(getCanonicalStorageStatus().mode).toBe('write-failed')
    put.mockRestore()
    error.mockRestore()

    const third = envelope({ entities: [], claims: [] })
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, third)

    // The retry path goes back to IndexedDB, not the legacy key.
    expect(await readCanonicalEnvelope()).toEqual(third)
    expect(getCanonicalStorageStatus()).toEqual({ mode: 'indexeddb', reason: null })
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()

    // A fresh hydration loads the newest record, not the stale first one.
    vi.resetModules()
    const { useStudioStore } = await import('./store')
    await useStudioStore.persist.rehydrate()
    expect(useStudioStore.getState().claims).toEqual([])
    expect(useStudioStore.getState().entities).toEqual([])
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
  })

  it('sustains a quota failure: the canonical record survives and the status stays failed', async () => {
    const first = envelope()
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, first)

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, envelope({ entities: [] }))
      await canonicalStudioStorage.setItem(
        STUDIO_STORAGE_KEY,
        envelope({ entities: [], claims: [] }),
      )

      expect(getCanonicalStorageStatus().mode).toBe('write-failed')
      expect(await readCanonicalEnvelope()).toEqual(first)
      expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
    } finally {
      put.mockRestore()
      error.mockRestore()
    }
  })

  it('reports a verified per-write result and retries the latest envelope', async () => {
    const first = envelope()
    expect(await persistCanonicalEnvelope(first)).toEqual({ ok: true, verified: true, error: null })
    expect(await readCanonicalEnvelope()).toEqual(first)

    const second = envelope({ entities: [] })
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failed = await persistCanonicalEnvelope(second)
    expect(failed.ok).toBe(false)
    expect(failed.verified).toBe(false)
    expect(failed.error).toContain('QuotaExceededError')
    expect(getCanonicalStorageStatus().mode).toBe('write-failed')
    put.mockRestore()
    error.mockRestore()

    // The retry re-attempts the newest in-memory envelope through the normal
    // write path and clears the failed status only once it verifies.
    expect(await retryCanonicalPersist()).toEqual({ ok: true, verified: true, error: null })
    expect(await readCanonicalEnvelope()).toEqual(second)
    expect(getCanonicalStorageStatus().mode).toBe('indexeddb')
  })

  it('serializes overlapping writes FIFO and settles on the newest result', async () => {
    const first = envelope()
    const second = envelope({ entities: [] })

    // Start both without awaiting the first: the second must queue behind it
    // rather than interleave (plan 264 finding 18).
    const firstRun = persistCanonicalEnvelope(first)
    const secondRun = persistCanonicalEnvelope(second)
    const [firstResult, secondResult] = await Promise.all([firstRun, secondRun])

    expect(firstResult).toEqual({ ok: true, verified: true, error: null })
    expect(secondResult).toEqual({ ok: true, verified: true, error: null })
    // The tail settles with the newest write: read-back is the second envelope.
    expect(await readCanonicalEnvelope()).toEqual(second)
    expect(await whenCanonicalWriteSettles()).toEqual(secondResult)
  })

  /**
   * Holds the next canonical write inside the at-rest write lock so a test can
   * queue later writes behind a genuinely in-flight one.
   */
  const holdNextWriteLock = () => {
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
    let holding = true
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
          if (!holding) return callback()
          holding = false
          started.resolve()
          return release.promise.then(callback)
        },
      },
    })
    return {
      started: started.promise,
      release: () => { release.resolve() },
      restore: () => {
        release.resolve()
        if (previous) Object.defineProperty(navigator, 'locks', previous)
        else Reflect.deleteProperty(navigator, 'locks')
      },
    }
  }

  it('resolves a queued retry against the newest write, not the one it saw at click time', async () => {
    const stale = envelope()
    const newest = envelope({ entities: [] })
    const hold = holdNextWriteLock()
    try {
      const staleRun = persistCanonicalEnvelope(stale)
      await hold.started
      // The retry banner is still up from an earlier failure. B is queued but
      // has not started, so `latestEnvelope` is still A when Retry is clicked.
      const newestRun = persistCanonicalEnvelope(newest)
      const retryRun = retryCanonicalPersist()

      hold.release()
      const [staleResult, newestResult, retryResult] = await Promise.all([
        staleRun,
        newestRun,
        retryRun,
      ])
      expect(staleResult.ok).toBe(true)
      expect(newestResult.ok).toBe(true)
      expect(retryResult.ok).toBe(true)

      // B is the final record: the retry must not re-land the older A after it.
      expect(await readCanonicalEnvelope()).toEqual(newest)
    } finally {
      hold.restore()
    }
  })

  it('reports a queued failure to a waiter started before it, without a retry', async () => {
    const stale = envelope()
    const failing = envelope({ entities: [] })
    const hold = holdNextWriteLock()
    const originalPut = IDBObjectStore.prototype.put
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      // Fail only the second envelope's record: the first write and the
      // metadata puts that follow it keep their real behavior.
      if (JSON.stringify(args[0]) === JSON.stringify(failing)) {
        throw new Error('QuotaExceededError')
      }
      return originalPut.apply(this, args)
    })
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const staleRun = persistCanonicalEnvelope(stale)
      await hold.started
      // The waiter observes the queue before B exists.
      const waiter = whenCanonicalWriteSettles()
      const failedRun = persistCanonicalEnvelope(failing)

      hold.release()
      await staleRun
      const waiterResult = await waiter
      const failedResult = await failedRun

      expect(failedResult.ok).toBe(false)
      expect(waiterResult).toEqual(failedResult)
      // The failed write never landed: A remains the last good record.
      expect(await readCanonicalEnvelope()).toEqual(stale)
    } finally {
      hold.restore()
      put.mockRestore()
      errorLog.mockRestore()
    }
  })

  it('treats a missing legacy adapter as unavailable, not as a legacy fallback', async () => {
    const blocked = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('SecurityError')
      },
    })
    try {
      // No IndexedDB either: both adapters are gone, so the write must report
      // failure with an 'unavailable' status instead of promising a legacy
      // fallback that never wrote anything.
      vi.stubGlobal('indexedDB', undefined)
      const result = await persistCanonicalEnvelope(envelope())
      expect(result.ok).toBe(false)
      expect(result.verified).toBe(false)
      expect(getCanonicalStorageStatus().mode).toBe('unavailable')
    } finally {
      vi.unstubAllGlobals()
      if (blocked) Object.defineProperty(window, 'localStorage', blocked)
      else delete (window as { localStorage?: Storage }).localStorage
    }
  })

  it('leaves an older supported version to zustand migration and moves it on the next write', async () => {
    const raw = JSON.stringify({ state: envelope().state, version: CURRENT_SCHEMA_VERSION - 1 })
    localStorage.setItem(STUDIO_STORAGE_KEY, raw)

    const loaded = await canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY)
    expect(loaded).toEqual({ state: envelope().state, version: CURRENT_SCHEMA_VERSION - 1 })
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBe(raw)
    expect(await readCanonicalEnvelope()).toBeNull()

    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, envelope())
    expect(await readCanonicalEnvelope()).toEqual(envelope())
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
  })

  it('lets two tabs read the same legacy envelope without a partial record', async () => {
    const raw = rawEnvelope()
    localStorage.setItem(STUDIO_STORAGE_KEY, raw)

    const [first, second] = await Promise.all([
      canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY),
      canonicalStudioStorage.getItem(STUDIO_STORAGE_KEY),
    ])
    expect(first).toEqual(envelope())
    expect(second).toEqual(envelope())
    expect(await readCanonicalEnvelope()).toEqual(envelope())
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
  })

  it('round-trips claims, canvas, and tags through a fresh store module', async () => {
    const rich = envelope({
      claims: [
        {
          id: 'claim-1',
          entityId: 'canonical-entity',
          statement: 'A persisted claim',
          confidence: 0.9,
          verification: 'verified',
          version: 1,
          editHistory: [],
        },
      ],
      graph: {
        nodes: [{ id: 'canonical-entity', label: 'Canonical Entity', type: 'note', x: 1, y: 2 }],
        edges: [],
      },
      mindMap: {
        nodes: [{ id: 'canonical-entity', label: 'Canonical Entity', type: 'note' }],
        edges: [],
      },
      links: [
        {
          id: 'link-1',
          sourceId: 'canonical-entity',
          targetId: 'canonical-entity',
          type: 'relates',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      tags: [{ id: 'tag-1', name: 'migrated' }],
    })
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, rich)

    vi.resetModules()
    const { useStudioStore } = await import('./store')
    await useStudioStore.persist.rehydrate()

    const state = useStudioStore.getState()
    expect(state.entities[0]?.id).toBe('canonical-entity')
    expect(state.claims[0]?.id).toBe('claim-1')
    expect(state.graph?.nodes[0]?.id).toBe('canonical-entity')
    expect(state.mindMap?.nodes[0]?.id).toBe('canonical-entity')
    expect(state.links?.[0]?.id).toBe('link-1')
    expect(state.tags?.[0]?.id).toBe('tag-1')
    expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
  })

  it('removes both canonical and metadata records on reset', async () => {
    await canonicalStudioStorage.setItem(STUDIO_STORAGE_KEY, envelope())
    expect(await readCanonicalEnvelope()).not.toBeNull()

    await canonicalStudioStorage.removeItem(STUDIO_STORAGE_KEY)

    expect(await readCanonicalEnvelope()).toBeNull()
    expect(localStorage.getItem(CANONICAL_META_KEY)).toBeNull()
  })
})
