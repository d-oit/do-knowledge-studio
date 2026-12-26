import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  acquireWriterLease,
  holdsWriterLease,
  releaseWriterLease,
  resetWriterLeaseForTests,
  WRITER_LOCK_NAME,
  type WriterLeaseDeps,
} from './writer-lease'

/**
 * Minimal LockManager mock simulating an origin-scoped lock shared across
 * tabs. `externalHolder` simulates another tab holding the lock; the mock's
 * own acquisitions use the 'self' client id.
 */
function createMockLocks() {
  let externalHolder: string | null = null
  let selfHolds = false
  const waiters: Array<() => void> = []

  const locks = {
    request: vi.fn(
      async (
        name: string,
        options: { mode?: string; ifAvailable?: boolean },
        callback: (lock: { name: string; mode: string } | null) => Promise<unknown>,
      ) => {
        const held = externalHolder !== null || selfHolds
        if (options.ifAvailable && held) {
          return callback(null)
        }
        if (held) {
          await new Promise<void>((resolve) => waiters.push(resolve))
        }
        selfHolds = true
        try {
          return await callback({ name, mode: options.mode ?? 'exclusive' })
        } finally {
          selfHolds = false
          waiters.shift()?.()
        }
      },
    ),
    query: vi.fn(async () => ({
      held:
        externalHolder !== null || selfHolds
          ? [{ name: WRITER_LOCK_NAME, mode: 'exclusive', clientId: externalHolder ?? 'self' }]
          : [],
      pending: [],
    })),
  } as unknown as LockManager

  return {
    locks,
    /** Simulate another tab acquiring the lock. */
    holdExternally: (tabId: string) => {
      externalHolder = tabId
    },
    /** Simulate the external tab releasing the lock. */
    releaseExternally: () => {
      externalHolder = null
      waiters.shift()?.()
    },
    /** True when the mock's own callback currently holds the lock. */
    get selfHolds() {
      return selfHolds
    },
  }
}

describe('writer-lease', () => {
  beforeEach(() => {
    resetWriterLeaseForTests()
  })

  afterEach(() => {
    resetWriterLeaseForTests()
  })

  it('acquires the lease when the lock is available', async () => {
    const mock = createMockLocks()
    const handle = await acquireWriterLease({ locks: mock.locks })
    expect(handle.held).toBe(true)
    expect(holdsWriterLease()).toBe(true)
    handle.release()
    expect(holdsWriterLease()).toBe(false)
  })

  it('returns held: false when another tab holds the lock', async () => {
    const mock = createMockLocks()
    mock.holdExternally('tab-b')
    const handle = await acquireWriterLease({ locks: mock.locks })
    expect(handle.held).toBe(false)
    expect(holdsWriterLease()).toBe(false)
  })

  it('acquires after the external holder releases', async () => {
    const mock = createMockLocks()
    mock.holdExternally('tab-b')
    const denied = await acquireWriterLease({ locks: mock.locks })
    expect(denied.held).toBe(false)

    mock.releaseExternally()
    const granted = await acquireWriterLease({ locks: mock.locks })
    expect(granted.held).toBe(true)
    granted.release()
  })

  it('returns the existing lease when already held', async () => {
    const mock = createMockLocks()
    const first = await acquireWriterLease({ locks: mock.locks })
    expect(first.held).toBe(true)
    const second = await acquireWriterLease({ locks: mock.locks })
    expect(second.held).toBe(true)
    // Only one underlying lock request was made.
    expect(mock.locks.request).toHaveBeenCalledTimes(1)
    first.release()
  })

  it('grants the lease unconditionally when Web Locks are unavailable (degraded)', async () => {
    const handle = await acquireWriterLease({ locks: undefined })
    expect(handle.held).toBe(true)
    expect(holdsWriterLease()).toBe(true)
    handle.release()
    expect(holdsWriterLease()).toBe(false)
  })

  it('calls onAcquired when the lease is granted', async () => {
    const mock = createMockLocks()
    const onAcquired = vi.fn()
    const handle = await acquireWriterLease({ locks: mock.locks, onAcquired })
    expect(handle.held).toBe(true)
    expect(onAcquired).toHaveBeenCalledTimes(1)
    handle.release()
  })

  it('does not call onAcquired when the lease is denied', async () => {
    const mock = createMockLocks()
    mock.holdExternally('tab-b')
    const onAcquired = vi.fn()
    const handle = await acquireWriterLease({ locks: mock.locks, onAcquired })
    expect(handle.held).toBe(false)
    expect(onAcquired).not.toHaveBeenCalled()
  })

  it('release is idempotent — safe to call when no lease is held', () => {
    expect(holdsWriterLease()).toBe(false)
    releaseWriterLease()
    expect(holdsWriterLease()).toBe(false)
    releaseWriterLease()
    expect(holdsWriterLease()).toBe(false)
  })

  it('a denied handle release is a no-op', async () => {
    const mock = createMockLocks()
    mock.holdExternally('tab-b')
    const handle = await acquireWriterLease({ locks: mock.locks })
    expect(handle.held).toBe(false)
    handle.release()
    expect(holdsWriterLease()).toBe(false)
    // The external holder is unaffected.
    mock.releaseExternally()
    const granted = await acquireWriterLease({ locks: mock.locks })
    expect(granted.held).toBe(true)
    granted.release()
  })

  it('uses the injected locks API instead of navigator.locks', async () => {
    const mock = createMockLocks()
    const deps: WriterLeaseDeps = { locks: mock.locks }
    const handle = await acquireWriterLease(deps)
    expect(handle.held).toBe(true)
    expect(mock.locks.request).toHaveBeenCalledWith(
      WRITER_LOCK_NAME,
      { mode: 'exclusive', ifAvailable: true },
      expect.any(Function),
    )
    handle.release()
  })

  it('returns held: false when the lock request rejects (PR Lens review)', async () => {
    const rejectingLocks = {
      request: vi.fn(async () => {
        throw new Error('SecurityError: locks disabled')
      }),
      query: vi.fn(async () => ({ held: [], pending: [] })),
    } as unknown as LockManager
    // Must resolve with held: false, not hang forever.
    const handle = await acquireWriterLease({ locks: rejectingLocks })
    expect(handle.held).toBe(false)
    expect(holdsWriterLease()).toBe(false)
  })

  it('clears lease state when onAcquired throws (PR Lens review)', async () => {
    const mock = createMockLocks()
    const onAcquired = vi.fn(() => {
      throw new Error('callback exploded')
    })
    const handle = await acquireWriterLease({ locks: mock.locks, onAcquired })
    // The callback threw after acquisition — the lock was freed by Web Locks
    // when the callback exited, so the lease must not report as held.
    expect(holdsWriterLease()).toBe(false)
    // A subsequent acquisition attempt must succeed (the lock was freed).
    const retry = await acquireWriterLease({ locks: mock.locks })
    expect(retry.held).toBe(true)
    retry.release()
    // Silence the unused handle warning — the first handle is stale.
    void handle
  })
})
