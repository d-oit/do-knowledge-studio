import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/** Mutable fixtures controlled by the module mocks below. */
const fixtures = vi.hoisted(() => ({
  sessionStatus: 'off' as 'off' | 'transitioning' | 'locked' | 'unlocked',
  encryptionEnabled: false,
  leaseHeld: true as boolean,
  sessionListeners: new Set<() => void>(),
}))

vi.mock('./at-rest-session', () => ({
  getAtRestSessionStatus: () => fixtures.sessionStatus,
  isAtRestEncryptionEnabled: () => fixtures.encryptionEnabled,
  subscribeToAtRestSession: (listener: () => void) => {
    fixtures.sessionListeners.add(listener)
    return () => fixtures.sessionListeners.delete(listener)
  },
}))

vi.mock('./writer-lease', () => ({
  acquireWriterLease: vi.fn(async () => ({
    held: fixtures.leaseHeld,
    release: vi.fn(),
  })),
  holdsWriterLease: () => fixtures.leaseHeld,
}))

import {
  bindWriterLeaseToSession,
  getWriterLeaseStatus,
  setWriterLeaseStatusForTests,
} from './writer-lease-session'
import { acquireWriterLease } from './writer-lease'

/** Triggers all subscribed session listeners. */
const notifySession = (): void => {
  for (const listener of fixtures.sessionListeners) listener()
}

/** Flushes pending microtasks so async sync completions land. */
const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

describe('bindWriterLeaseToSession', () => {
  let originalLocks: PropertyDescriptor | undefined

  beforeEach(() => {
    fixtures.sessionStatus = 'off'
    fixtures.encryptionEnabled = false
    fixtures.leaseHeld = true
    fixtures.sessionListeners.clear()
    setWriterLeaseStatusForTests('not-required')
    vi.mocked(acquireWriterLease).mockClear()
    // Stub navigator.locks so the degraded-mode detection sees Locks as
    // available — jsdom does not define it.
    originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: vi.fn(), query: vi.fn() },
    })
  })

  afterEach(() => {
    fixtures.sessionListeners.clear()
    if (originalLocks) {
      Object.defineProperty(navigator, 'locks', originalLocks)
    } else {
      delete (navigator as { locks?: unknown }).locks
    }
  })

  it('does not acquire when encryption is off', async () => {
    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(acquireWriterLease).not.toHaveBeenCalled()
    expect(getWriterLeaseStatus()).toBe('not-required')
    unbind()
  })

  it('acquires the lease when the session becomes unlocked', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true
    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(acquireWriterLease).toHaveBeenCalledTimes(1)
    expect(getWriterLeaseStatus()).toBe('held')
    unbind()
  })

  it('releases the lease when the session locks', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true
    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(getWriterLeaseStatus()).toBe('held')

    fixtures.sessionStatus = 'locked'
    notifySession()
    await flush()
    // The handle's release was called during the lock transition.
    expect(getWriterLeaseStatus()).not.toBe('held')
    unbind()
  })

  it('releases the lease when encryption is disabled', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true
    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(getWriterLeaseStatus()).toBe('held')

    fixtures.sessionStatus = 'off'
    fixtures.encryptionEnabled = false
    notifySession()
    await flush()
    expect(getWriterLeaseStatus()).toBe('not-required')
    unbind()
  })

  it('reports denied when another tab holds the lease', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true
    fixtures.leaseHeld = false
    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(getWriterLeaseStatus()).toBe('denied')
    unbind()
  })

  it('releases the lease on pagehide (tab teardown)', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true

    // Capture the handle's release fn so we can assert it was called.
    const release = vi.fn()
    vi.mocked(acquireWriterLease).mockImplementationOnce(async () => ({
      held: true,
      release,
    }))

    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(getWriterLeaseStatus()).toBe('held')

    // PR Lens review: assert release() was called on pagehide, and that
    // the status reflects the release — not just the post-unbind state.
    window.dispatchEvent(new Event('pagehide'))
    expect(release).toHaveBeenCalledTimes(1)
    expect(getWriterLeaseStatus()).toBe('not-required')
    unbind()
  })

  it('reports degraded when Web Locks are unavailable', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true
    // Remove the navigator.locks stub to simulate a browser without Web Locks.
    delete (navigator as { locks?: unknown }).locks
    const unbind = bindWriterLeaseToSession({ locks: undefined })
    await flush()
    expect(getWriterLeaseStatus()).toBe('degraded')
    unbind()
  })

  it('unbind releases the lease and detaches listeners', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true
    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(fixtures.sessionListeners.size).toBe(1)

    unbind()
    expect(fixtures.sessionListeners.size).toBe(0)
    expect(getWriterLeaseStatus()).toBe('not-required')
  })

  it('releases a stale acquisition when the session locks mid-flight (epoch check)', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true

    // Make acquisition pending — we control when it resolves. A holder object
    // avoids TS narrowing the resolver to null at the call site.
    const pending: {
      resolve: ((handle: { held: boolean; release: () => void }) => void) | null
    } = { resolve: null }
    vi.mocked(acquireWriterLease).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          pending.resolve = resolve
        }),
    )

    const unbind = bindWriterLeaseToSession()
    await flush()
    expect(getWriterLeaseStatus()).toBe('acquiring')

    // Session locks while acquisition is pending.
    fixtures.sessionStatus = 'locked'
    const release = vi.fn()
    pending.resolve?.({ held: true, release })
    await flush()

    // The stale lease must be released, not held.
    expect(release).toHaveBeenCalled()
    expect(getWriterLeaseStatus()).not.toBe('held')
    unbind()
  })

  it('does not acquire when encryption is disabled mid-flight (epoch check)', async () => {
    fixtures.sessionStatus = 'unlocked'
    fixtures.encryptionEnabled = true

    const pending: {
      resolve: ((handle: { held: boolean; release: () => void }) => void) | null
    } = { resolve: null }
    vi.mocked(acquireWriterLease).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          pending.resolve = resolve
        }),
    )

    const unbind = bindWriterLeaseToSession()
    await flush()

    // Encryption disabled while acquisition is pending.
    fixtures.sessionStatus = 'off'
    fixtures.encryptionEnabled = false
    const release = vi.fn()
    pending.resolve?.({ held: true, release })
    await flush()

    expect(release).toHaveBeenCalled()
    expect(getWriterLeaseStatus()).toBe('not-required')
    unbind()
  })
})
