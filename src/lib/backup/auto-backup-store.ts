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
/** Separate record: the handle the last successful run wrote into (#1455). */
export const AUTO_BACKUP_LAST_RUN_HANDLE_KEY = 'last-run-backup-dir'

/** Minimal shape of the handle this module persists (FSA types vary by TS lib). */
export type DirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  /** FSA identity comparison; absent in browsers with partial FSA support (#1455). */
  isSameEntry?: (other: FileSystemHandle) => Promise<boolean>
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

/** Returns the handle the last successful run wrote into, or null (#1455). */
export const loadLastRunBackupDirectory = async (): Promise<DirectoryHandle | null> => {
  try {
    const handle = await withStore<DirectoryHandle | undefined>('readonly', (store) =>
      store.get(AUTO_BACKUP_LAST_RUN_HANDLE_KEY),
    )
    return handle ?? null
  } catch (error) {
    log.warn('Last-run backup directory handle could not be loaded', { error })
    return null
  }
}

/** Records the handle a successful run wrote into (#1455). */
export const saveLastRunBackupDirectory = async (handle: DirectoryHandle): Promise<void> => {
  await withStore('readwrite', (store) => store.put(handle, AUTO_BACKUP_LAST_RUN_HANDLE_KEY))
}

/**
 * Best-effort variant of {@link saveLastRunBackupDirectory} (#1455 review): a
 * failure is swallowed so it cannot abort the caller's settings save — the
 * backup itself succeeded and `lastRunAt`/`lastSignature` must still advance.
 * The next successful run re-records the handle.
 */
export const trySaveLastRunBackupDirectory = async (handle: DirectoryHandle): Promise<void> => {
  try {
    await saveLastRunBackupDirectory(handle)
  } catch {
    // Best-effort only; see above.
  }
}

/** Forgets the last-run handle (user disconnected the directory). */
export const clearLastRunBackupDirectory = async (): Promise<void> => {
  await withStore('readwrite', (store) => store.delete(AUTO_BACKUP_LAST_RUN_HANDLE_KEY))
}

/**
 * Compares two directory handles for identity (#1455).
 *
 * Returns `true` when both handles point to the same directory, `false` when
 * they are distinct, and `null` when identity cannot be determined — either
 * because no previous handle was recorded or because `isSameEntry()` is
 * unavailable. Callers must treat `null` conservatively: a name match alone
 * must never suppress a backup, since two distinct directories can share a
 * display name.
 */
export const compareDirectoryIdentity = async (
  current: DirectoryHandle,
  previous: DirectoryHandle | null,
): Promise<boolean | null> => {
  if (previous === null) return null
  if (typeof current.isSameEntry !== 'function') return null
  try {
    return await current.isSameEntry(previous)
  } catch (error) {
    log.warn('Directory identity comparison failed', { error })
    return null
  }
}
