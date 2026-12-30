/**
 * Durable device identity for sync record ownership (#1448 follow-up).
 *
 * localStorage is only a cache. The ID is mirrored in the Yjs replica's
 * existing `custom` store so clearing localStorage cannot make records stamped
 * by this device look remote and bypass scope reconciliation. No canonical
 * corpus shape or schema version changes are involved.
 */
import { z } from 'zod'

export const DEVICE_ID_STORAGE_KEY = 'dks-device-id'
export const SYNC_REPLICA_DB_NAME = 'dks-sync'
export const DEVICE_ID_REPLICA_KEY = 'deviceId'

const CUSTOM_STORE = 'custom'
const UPDATES_STORE = 'updates'
const DEVICE_ID_SCHEMA = z.string().min(1)

let localDeviceId = ''
let recovery: Promise<string> | null = null
const recoveryListeners = new Set<() => void>()

/** Subscribe to a fresh successful recovery, used to re-arm a failed bridge. */
export const subscribeDeviceIdentityRecovery = (listener: () => void): (() => void) => {
  recoveryListeners.add(listener)
  return () => { recoveryListeners.delete(listener) }
}

/** Get the cached identity, generating the legacy local-only ID if needed. */
export function getDeviceId(): string {
  if (localDeviceId) return localDeviceId
  const stored = localStorage.getItem(DEVICE_ID_STORAGE_KEY)
  if (stored) {
    localDeviceId = stored
  } else {
    localDeviceId = crypto.randomUUID()
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, localDeviceId)
  }
  return localDeviceId
}

/** Open the same unversioned database and stores used by y-indexeddb. */
const openReplicaDatabase = (): Promise<IDBDatabase> => {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>()
  const request = indexedDB.open(SYNC_REPLICA_DB_NAME)
  request.onupgradeneeded = () => {
    const db = request.result
    if (!db.objectStoreNames.contains(CUSTOM_STORE)) db.createObjectStore(CUSTOM_STORE)
    if (!db.objectStoreNames.contains(UPDATES_STORE)) {
      db.createObjectStore(UPDATES_STORE, { autoIncrement: true })
    }
  }
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error ?? new Error('Could not open sync identity storage'))
  request.onblocked = () => reject(new Error('Sync identity storage is blocked by another tab'))
  return promise
}

/** Read and validate the durable ID; undefined means no mirror exists yet. */
const readReplicaDeviceId = async (): Promise<string | null> => {
  if (typeof indexedDB === 'undefined') return null
  const db = await openReplicaDatabase()
  try {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>()
    const transaction = db.transaction(CUSTOM_STORE, 'readonly')
    const request = transaction.objectStore(CUSTOM_STORE).get(DEVICE_ID_REPLICA_KEY)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not read sync identity'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Sync identity read aborted'))
    const value = await promise
    if (value === undefined) return null
    const parsed = DEVICE_ID_SCHEMA.safeParse(value)
    if (!parsed.success) throw new Error('Sync identity metadata is invalid')
    return parsed.data
  } finally {
    db.close()
  }
}

/** Mirror the ID in the replica metadata store. */
const writeReplicaDeviceId = async (deviceId: string): Promise<void> => {
  if (typeof indexedDB === 'undefined') return
  const db = await openReplicaDatabase()
  try {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const transaction = db.transaction(CUSTOM_STORE, 'readwrite')
    transaction.objectStore(CUSTOM_STORE).put(deviceId, DEVICE_ID_REPLICA_KEY)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Sync identity write aborted'))
    transaction.onerror = () => reject(transaction.error ?? new Error('Sync identity write failed'))
    await promise
  } finally {
    db.close()
  }
}

/**
 * Recover identity before any bridge write or room transport.
 *
 * A durable ID wins over a conflicting cache because origin stamps already in
 * the replica belong to that identity. Storage failures reject and keep sync
 * closed rather than risking a new identity that fails open on old records.
 */
export const restoreDeviceIdentity = async (): Promise<string> => {
  if (recovery !== null) return recovery
  recovery = (async () => {
    const cached = getDeviceId()
    const persisted = await readReplicaDeviceId()
    const deviceId = persisted ?? cached
    if (deviceId !== cached) {
      localDeviceId = deviceId
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId)
    }
    if (persisted !== deviceId) await writeReplicaDeviceId(deviceId)
    return deviceId
  })()
  try {
    const deviceId = await recovery
    for (const listener of [...recoveryListeners]) listener()
    return deviceId
  } catch (error) {
    recovery = null
    throw error
  }
}

/** Invalidate only the recovery promise; the current identity stays cached. */
export const invalidateDeviceIdentityRecovery = (): void => {
  recovery = null
}

/** Reset module state only; tests control localStorage and IndexedDB separately. */
export const resetDeviceIdentityForTests = (): void => {
  localDeviceId = ''
  recovery = null
  recoveryListeners.clear()
}
