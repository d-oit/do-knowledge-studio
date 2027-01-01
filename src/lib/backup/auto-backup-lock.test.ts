import { describe, it, expect, vi } from 'vitest'
import { withAutoBackupLock, type AutoBackupLockManager } from './auto-backup-lock'

/** Minimal deferred gate for ordering assertions. */
const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('withAutoBackupLock', () => {
  it('serializes same-tab callers in-process even when Web Locks run callbacks inline (#1506)', async () => {
    const inlineLocks = {
      request: async (
        _name: string,
        _options: unknown,
        callback: (lock: unknown) => Promise<unknown>,
      ) => callback({}),
    } as unknown as AutoBackupLockManager
    const firstStarted = deferred()
    const releaseFirst = deferred()
    const order: string[] = []
    const first = withAutoBackupLock(
      async () => {
        order.push('first-start')
        firstStarted.resolve()
        await releaseFirst.promise
        order.push('first-end')
        return 1
      },
      { locks: inlineLocks },
    )
    await firstStarted.promise
    const second = withAutoBackupLock(
      async () => {
        order.push('second')
        return 2
      },
      { locks: inlineLocks },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['first-start'])
    releaseFirst.resolve()
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2])
    expect(order).toEqual(['first-start', 'first-end', 'second'])
  })

  it('falls back to the in-process queue when the Web Lock request rejects (#1506)', async () => {
    const rejectingLocks = {
      request: vi.fn(async () => {
        throw new DOMException('blocked', 'SecurityError')
      }),
    } as unknown as AutoBackupLockManager
    const first = deferred()
    const release = deferred()
    const order: string[] = []
    const runFirst = withAutoBackupLock(
      async () => {
        order.push('first-start')
        first.resolve()
        await release.promise
        order.push('first-end')
        return 'a'
      },
      { locks: rejectingLocks },
    )
    await first.promise
    const runSecond = withAutoBackupLock(
      async () => {
        order.push('second')
        return 'b'
      },
      { locks: rejectingLocks },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['first-start'])
    release.resolve()
    await expect(Promise.all([runFirst, runSecond])).resolves.toEqual(['a', 'b'])
    expect(order).toEqual(['first-start', 'first-end', 'second'])
  })

  it('releases the in-process lock when the operation throws (#1506)', async () => {
    const noLocks = { request: undefined } as unknown as AutoBackupLockManager
    await expect(
      withAutoBackupLock(
        async () => {
          throw new Error('boom')
        },
        { locks: noLocks },
      ),
    ).rejects.toThrow('boom')
    await expect(withAutoBackupLock(async () => 'ok', { locks: noLocks })).resolves.toBe('ok')
  })

  it('requests the exclusive named Web Lock before running (#1506)', async () => {
    const request = vi.fn(
      async (
        _name: string,
        _options: unknown,
        callback: (lock: unknown) => Promise<unknown>,
      ) => callback({}),
    )
    const locks = { request } as unknown as AutoBackupLockManager
    await expect(withAutoBackupLock(async () => 7, { locks })).resolves.toBe(7)
    expect(request).toHaveBeenCalledWith(
      'dks-auto-backup-write',
      { mode: 'exclusive' },
      expect.any(Function),
    )
  })
})
