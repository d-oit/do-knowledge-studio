import '@/test/fake-idb'
/**
 * Canonical write-queue semantics (plan 264 finding 18, issue #1395).
 *
 * The reset drain from #1385 only proves cleanup. These tests hold a real
 * canonical write in flight with a deferred promise and pin the queue itself:
 * FIFO order, the drain loop of `whenCanonicalWriteSettles`, queue rejection,
 * reset draining, lock changes and session routing at each write's turn.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import { STUDIO_STORAGE_KEY } from './hydration'
import {
  CANONICAL_RECORD_KEY,
  getCanonicalStorageStatus,
  HYDRATION_PENDING_WRITE_ERROR,
  persistCanonicalEnvelope,
  readCanonicalEnvelope,
  resetCanonicalStorageForTests,
  retryCanonicalPersist,
  whenCanonicalWriteSettles,
} from './canonical-storage'
import { readIndexedRawRecord } from './canonical-storage-idb'
import { setLegacyPreferred } from './canonical-storage-write'
import { beginStoreHydration, endStoreHydration } from './hydration-guard'
import {
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from './at-rest-session'

const SUCCESS = { ok: true, verified: true, error: null }

/** Minimal valid persisted envelope carrying one recognizable entity. */
const markedEnvelope = (marker: string) => ({
  state: {
    entities: [
      {
        id: `entity-${marker}`,
        name: `Entity ${marker}`,
        type: 'note',
        description: '',
        content: `Body ${marker}`,
        tags: [marker],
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
  },
  version: CURRENT_SCHEMA_VERSION,
})

/** Lets already-scheduled microtasks run without any timer or sleep. */
const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

interface WriteGate {
  started: Promise<void>
  markStarted: () => void
  release: Promise<void>
  releaseGate: () => void
}

/**
 * Holds selected canonical writes at the at-rest write lock, one deferred per
 * write in launch order. Write 1 is the first canonical record write after the
 * helper is installed; only writes listed in `heldWrites` wait for a release.
 */
const holdWriteLocks = (heldWrites: readonly number[]) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
  const gates = new Map<number, WriteGate>()
  for (const writeNumber of heldWrites) {
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    gates.set(writeNumber, {
      started: started.promise,
      markStarted: () => started.resolve(),
      release: release.promise,
      releaseGate: () => release.resolve(),
    })
  }
  let calls = 0
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        calls += 1
        const gate = gates.get(calls)
        if (!gate) return callback()
        gate.markStarted()
        return gate.release.then(() => callback())
      },
    },
  })
  return {
    started: (writeNumber: number): Promise<void> => {
      const gate = gates.get(writeNumber)
      if (!gate) throw new Error(`write ${writeNumber} is not held`)
      return gate.started
    },
    release: (writeNumber: number): void => {
      const gate = gates.get(writeNumber)
      if (!gate) throw new Error(`write ${writeNumber} is not held`)
      gate.releaseGate()
    },
    restore: (): void => {
      for (const gate of gates.values()) gate.releaseGate()
      if (previous) Object.defineProperty(navigator, 'locks', previous)
      else Reflect.deleteProperty(navigator, 'locks')
    },
  }
}

/** Records the entity id of every canonical record put, in land order. */
const recordWriteOrder = () => {
  const order: string[] = []
  const originalPut = IDBObjectStore.prototype.put
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['put']>
  ) {
    if (args[1] === CANONICAL_RECORD_KEY) {
      const record = args[0] as { state?: { entities?: Array<{ id?: string }> } }
      const id = record.state?.entities?.[0]?.id
      if (typeof id === 'string') order.push(id)
    }
    return originalPut.apply(this, args)
  })
  return { order, restore: () => spy.mockRestore() }
}

describe('canonical write queue', () => {
  beforeEach(async () => {
    localStorage.clear()
    await resetCanonicalStorageForTests()
  })

  it('holds A, queues B, enqueues C during the drain, and resolves the waiter last', async () => {
    const writes = recordWriteOrder()
    const hold = holdWriteLocks([1, 3])
    try {
      const aRun = persistCanonicalEnvelope(markedEnvelope('a'))
      await hold.started(1)
      // A is genuinely in flight at the write lock: nothing has landed yet.
      expect(writes.order).toEqual([])

      const bRun = persistCanonicalEnvelope(markedEnvelope('b'))
      let waiterSettled = false
      const waiter = whenCanonicalWriteSettles().then((result) => {
        waiterSettled = true
        return result
      })
      // C arrives while the waiter is draining: it must chase the new tail.
      const cRun = persistCanonicalEnvelope(markedEnvelope('c'))
      await flushMicrotasks()
      expect(waiterSettled).toBe(false)
      expect(writes.order).toEqual([])

      hold.release(1)
      const [aResult, bResult] = await Promise.all([aRun, bRun])
      await hold.started(3)
      await flushMicrotasks()
      expect(aResult).toEqual(SUCCESS)
      expect(bResult).toEqual(SUCCESS)
      // A then B landed in order; C is now in flight behind them.
      expect(writes.order).toEqual(['entity-a', 'entity-b'])
      // B has settled, but the waiter must not resolve before C lands.
      expect(waiterSettled).toBe(false)

      hold.release(3)
      const [cResult, waiterResult] = await Promise.all([cRun, waiter])
      expect(cResult).toEqual(SUCCESS)
      expect(waiterResult).toEqual(cResult)
      expect(waiterSettled).toBe(true)
      expect(writes.order).toEqual(['entity-a', 'entity-b', 'entity-c'])
      // The latest durable content is C, not B or A.
      expect(await readCanonicalEnvelope()).toEqual(markedEnvelope('c'))
    } finally {
      hold.restore()
      writes.restore()
    }
  })

  it('turns a rejected queued write into a failed tail result and keeps draining', async () => {
    const hold = holdWriteLocks([1])
    try {
      const a = markedEnvelope('a')
      const aRun = persistCanonicalEnvelope(a)
      await hold.started(1)

      const circular: Record<string, unknown> = {}
      circular.self = circular
      const unserializable = markedEnvelope('broken') as {
        state: Record<string, unknown>
        version: number
      }
      unserializable.state.circular = circular

      const badOutcome = persistCanonicalEnvelope(unserializable).then(
        (result) => ({ settled: 'fulfilled' as const, result }),
        (error: unknown) => ({ settled: 'rejected' as const, error }),
      )
      const waiter = whenCanonicalWriteSettles()
      hold.release(1)

      const [aResult, outcome, waiterResult] = await Promise.all([aRun, badOutcome, waiter])
      expect(aResult).toEqual(SUCCESS)
      expect(outcome.settled).toBe('rejected')
      if (outcome.settled === 'rejected') {
        expect(outcome.error).toBeInstanceOf(TypeError)
        expect((outcome.error as Error).message).toMatch(/circular/i)
      }
      // The queue tail never exposes the rejection: it settles with a result.
      expect(waiterResult.ok).toBe(false)
      expect(waiterResult.verified).toBe(false)
      expect(waiterResult.error).toMatch(/circular/i)
      expect(await readCanonicalEnvelope()).toEqual(a)

      // The rejection does not poison the queue: the next write still lands.
      const c = markedEnvelope('c')
      expect(await persistCanonicalEnvelope(c)).toEqual(SUCCESS)
      expect(await readCanonicalEnvelope()).toEqual(c)
    } finally {
      hold.restore()
    }
  })

  it('drains an in-flight write and a write queued during reset before deleting', async () => {
    const hold = holdWriteLocks([1])
    try {
      const aRun = persistCanonicalEnvelope(markedEnvelope('a'))
      await hold.started(1)

      let resetDone = false
      const resetting = resetCanonicalStorageForTests().then(() => {
        resetDone = true
      })
      await flushMicrotasks()
      // Reset is waiting on the in-flight write, not racing past it.
      expect(resetDone).toBe(false)

      const bRun = persistCanonicalEnvelope(markedEnvelope('b'))
      await flushMicrotasks()
      expect(resetDone).toBe(false)

      hold.release(1)
      await resetting
      expect(await aRun).toEqual(SUCCESS)
      expect(await bRun).toEqual(SUCCESS)
      // Both writes were drained before the delete: no straggler record survives.
      expect(await readIndexedRawRecord()).toBeNull()
      expect(getCanonicalStorageStatus().mode).toBe('unavailable')
    } finally {
      hold.restore()
    }
  })

  it('applies a lock acquired while a write is in flight to the queued write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const lastGood = markedEnvelope('good')
    await persistCanonicalEnvelope(lastGood)
    const rawBefore = await readIndexedRawRecord()
    const hold = holdWriteLocks([1])
    try {
      const held = persistCanonicalEnvelope(markedEnvelope('a'))
      await hold.started(1)

      // The session locks while A is already in flight; B is queued and must
      // see the locked session at its own turn.
      setAtRestEncryptionEnabled(true)
      lockAtRestSession()
      const queued = persistCanonicalEnvelope(markedEnvelope('b'))
      const waiter = whenCanonicalWriteSettles()
      hold.release(1)

      const [heldResult, queuedResult, waiterResult] = await Promise.all([held, queued, waiter])
      expect(heldResult.ok).toBe(false)
      expect(queuedResult).toEqual({
        ok: false,
        verified: false,
        error: 'the encrypted workspace is locked',
      })
      expect(waiterResult).toEqual(queuedResult)
      expect(getCanonicalStorageStatus().mode).toBe('locked')
      // The last good record survives untouched; nothing fell back to plaintext.
      expect(await readIndexedRawRecord()).toEqual(rawBefore)
      expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
    } finally {
      hold.restore()
      setAtRestEncryptionEnabled(false)
      lockAtRestSession()
      warn.mockRestore()
    }
  })

  it('refuses writes while store hydration is pending and keeps the stored record', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stored = markedEnvelope('stored')
    expect(await persistCanonicalEnvelope(stored)).toEqual(SUCCESS)
    const rawBefore = await readIndexedRawRecord()

    beginStoreHydration()
    try {
      const refused = {
        ok: false,
        verified: false,
        error: HYDRATION_PENDING_WRITE_ERROR,
      }
      expect(await persistCanonicalEnvelope(markedEnvelope('seed'))).toEqual(refused)
      // A retry during loading is refused too and cannot bypass the gate.
      expect(await retryCanonicalPersist()).toEqual(refused)
      // The legacy route is behind the same gate: no plaintext fallback write.
      setLegacyPreferred(true)
      try {
        expect(await persistCanonicalEnvelope(markedEnvelope('legacy-seed'))).toEqual(refused)
        expect(localStorage.getItem(STUDIO_STORAGE_KEY)).toBeNull()
      } finally {
        setLegacyPreferred(false)
      }
      // Loading is normal: no failure status, no retry banner, record untouched.
      expect(getCanonicalStorageStatus()).toEqual({ mode: 'indexeddb', reason: null })
      expect(await readIndexedRawRecord()).toEqual(rawBefore)
      await whenCanonicalWriteSettles()
      expect(await readCanonicalEnvelope()).toEqual(stored)
    } finally {
      endStoreHydration()
      warn.mockRestore()
    }

    const afterHydration = markedEnvelope('after')
    expect(await persistCanonicalEnvelope(afterHydration)).toEqual(SUCCESS)
    expect(await readCanonicalEnvelope()).toEqual(afterHydration)
  })

  it('routes a queued write using the session state at its serialized turn', async () => {
    const hold = holdWriteLocks([1])
    try {
      const aRun = persistCanonicalEnvelope(markedEnvelope('a'))
      await hold.started(1)

      // The session switches to legacy routing after A launched; B must obey
      // the routing at B's own turn instead of the one it was queued under.
      setLegacyPreferred(true)
      const b = markedEnvelope('b')
      const bRun = persistCanonicalEnvelope(b)
      const waiter = whenCanonicalWriteSettles()
      hold.release(1)

      const [aResult, bResult, waiterResult] = await Promise.all([aRun, bRun, waiter])
      expect(aResult).toEqual(SUCCESS)
      expect(bResult).toEqual(SUCCESS)
      expect(waiterResult).toEqual(bResult)
      expect(getCanonicalStorageStatus()).toEqual({ mode: 'legacy-fallback', reason: null })
      // Canonical IndexedDB keeps A; B landed in the legacy key instead.
      expect(await readCanonicalEnvelope()).toEqual(markedEnvelope('a'))
      expect(JSON.parse(localStorage.getItem(STUDIO_STORAGE_KEY) ?? 'null')).toEqual(b)
    } finally {
      hold.restore()
      setLegacyPreferred(false)
    }
  })
})
