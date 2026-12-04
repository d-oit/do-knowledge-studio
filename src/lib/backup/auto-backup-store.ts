/**
 * IndexedDB persistence for the auto-backup directory handle (ADR 059 §2).
 *
 * One small database (`dks-auto-backup`) with a single `handles` store keeps
 * the `FileSystemDirectoryHandle` across sessions. Structured clone persists
 * the handle itself; the Chromium permission grant does NOT survive, so the
 * panel re-requests it behind an explicit user gesture.
 */
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for auto-backup store logs. */
const log = logger.child({ area: 'backup' })

/** Database and store names for the handle persistence. */
export const AUTO_BACKUP_DB_NAME = 'dks-auto-backup'
export const AUTO_BACKUP_HANDLE_STORE = 'handles'
/** Single-record key: this store holds exactly the chosen directory. */
export const AUTO_BACKUP_HANDLE_KEY = 'backup-dir'

/** Minimal shape of the handle this module persists (FSA types vary by TS lib). */
export type DirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
}

/** Opens (creating once) the handle database. */
const openHandleDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(AUTO_BACKUP_DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(AUTO_BACKUP_HANDLE_STORE)) {
        db.createObjectStore(AUTO_BACKUP_HANDLE_STORE)
      }
    }
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB open failed'))
    }
  })

/** Runs one transaction against the handle store and resolves its request. */
const withStore = async <T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const db = await openHandleDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(AUTO_BACKUP_HANDLE_STORE, mode).objectStore(AUTO_BACKUP_HANDLE_STORE))
      request.onsuccess = () => {
        resolve(request.result)
      }
      request.onerror = () => {
        reject(request.error ?? new Error('IndexedDB request failed'))
      }
    })
  } finally {
    db.close()
  }
}

/** Returns the persisted directory handle, or null when none was chosen. */
export const loadBackupDirectory = async (): Promise<DirectoryHandle | null> => {
  try {
    const handle = await withStore<DirectoryHandle | undefined>('readonly', (store) =>
      store.get(AUTO_BACKUP_HANDLE_KEY),
    )
    return handle ?? null
  } catch (error) {
    log.warn('Auto-backup directory handle could not be loaded', { error })
    return null
  }
}

/** Persists the chosen directory handle. */
export const saveBackupDirectory = async (handle: DirectoryHandle): Promise<void> => {
  await withStore('readwrite', (store) => store.put(handle, AUTO_BACKUP_HANDLE_KEY))
}

/** Forgets the chosen directory (user disconnected it). */
export const clearBackupDirectory = async (): Promise<void> => {
  await withStore('readwrite', (store) => store.delete(AUTO_BACKUP_HANDLE_KEY))
}

/** Current permission for the persisted handle without prompting. */
export const queryBackupPermission = async (
  handle: DirectoryHandle,
): Promise<PermissionState> => {
  if (handle.queryPermission === undefined) return 'granted'
  return handle.queryPermission({ mode: 'readwrite' })
}

/** Prompts for readwrite permission; must run inside a user gesture. */
export const requestBackupPermission = async (
  handle: DirectoryHandle,
): Promise<PermissionState> => {
  if (handle.requestPermission === undefined) return 'granted'
  return handle.requestPermission({ mode: 'readwrite' })
}
