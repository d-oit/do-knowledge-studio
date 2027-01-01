import '@/test/fake-idb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { originFromRecord, setVersionedRecord } from './causality'
import { destroy, getDoc, getSyncDoc, purgeSyncReplica } from './doc'
import {
  DEVICE_ID_REPLICA_KEY,
  DEVICE_ID_STORAGE_KEY,
  SYNC_REPLICA_DB_NAME,
  getDeviceId,
  resetDeviceIdentityForTests,
  restoreDeviceIdentity,
  subscribeDeviceIdentityRecovery,
} from './device-identity'

const deleteReplica = async (): Promise<void> => {
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const request = indexedDB.deleteDatabase(SYNC_REPLICA_DB_NAME)
  request.onsuccess = () => resolve()
  request.onerror = () => reject(request.error ?? new Error('Could not delete test replica'))
  request.onblocked = () => reject(new Error('Test replica deletion is blocked'))
  await promise
}

const readMirror = async (): Promise<unknown> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(SYNC_REPLICA_DB_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('custom', 'readonly').objectStore('custom').get(DEVICE_ID_REPLICA_KEY)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

beforeEach(async () => {
  destroy()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetDeviceIdentityForTests()
  localStorage.clear()
  await deleteReplica()
})

afterEach(async () => {
  destroy()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetDeviceIdentityForTests()
  localStorage.clear()
  await deleteReplica()
})

describe('durable sync device identity', () => {
  it('recovers the durable ID after localStorage loss and an early temporary ID', async () => {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'device-one')
    await expect(restoreDeviceIdentity()).resolves.toBe('device-one')
    expect(await readMirror()).toBe('device-one')

    resetDeviceIdentityForTests()
    localStorage.clear()
    const temporary = getDeviceId()
    expect(temporary).not.toBe('device-one')

    await expect(restoreDeviceIdentity()).resolves.toBe('device-one')
    expect(getDeviceId()).toBe('device-one')
    expect(localStorage.getItem(DEVICE_ID_STORAGE_KEY)).toBe('device-one')
  })

  it('prefers the durable ID over a conflicting replacement cache', async () => {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'durable-id')
    await restoreDeviceIdentity()
    resetDeviceIdentityForTests()
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'replacement-id')

    await expect(restoreDeviceIdentity()).resolves.toBe('durable-id')
    expect(localStorage.getItem(DEVICE_ID_STORAGE_KEY)).toBe('durable-id')
    expect(await readMirror()).toBe('durable-id')
  })

  it('rejects storage failure instead of failing open, then retries', async () => {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'cached-id')
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('identity storage blocked')
    })

    await expect(restoreDeviceIdentity()).rejects.toThrow('identity storage blocked')

    vi.restoreAllMocks()
    await expect(restoreDeviceIdentity()).resolves.toBe('cached-id')
    expect(await readMirror()).toBe('cached-id')
  })

  it('keeps recovered identity aligned with existing record origin stamps', async () => {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'device-one')
    await restoreDeviceIdentity()
    getDoc()
    setVersionedRecord(getSyncDoc().entities, 'entities', 'private', { id: 'private' })
    expect(originFromRecord(getSyncDoc().entities.get('private'))).toBe('device-one')

    resetDeviceIdentityForTests()
    localStorage.clear()
    getDeviceId()
    await expect(restoreDeviceIdentity()).resolves.toBe('device-one')

    expect(getDeviceId()).toBe(originFromRecord(getSyncDoc().entities.get('private')))
  })

  it('notifies subscribers for a fresh recovery but not a cached read', async () => {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'device-one')
    const listener = vi.fn()
    const unsubscribe = subscribeDeviceIdentityRecovery(listener)

    await restoreDeviceIdentity()
    await restoreDeviceIdentity()

    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('re-mirrors the preserved identity after purge invalidates recovery', async () => {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'device-one')
    await restoreDeviceIdentity()
    await purgeSyncReplica()

    await expect(restoreDeviceIdentity()).resolves.toBe('device-one')
    expect(await readMirror()).toBe('device-one')

    resetDeviceIdentityForTests()
    localStorage.clear()
    await expect(restoreDeviceIdentity()).resolves.toBe('device-one')
  })

  it('keeps the legacy local-only fallback when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined)
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, 'legacy-id')

    await expect(restoreDeviceIdentity()).resolves.toBe('legacy-id')
    expect(getDeviceId()).toBe('legacy-id')
  })
})
