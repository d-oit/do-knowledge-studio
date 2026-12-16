/**
 * Fresh, file-isolated fake IndexedDB for tests.
 *
 * Replaces the previous per-file `import '@/test/fake-idb'`: `/auto`
 * evaluates once per worker (external node_modules are cached across test
 * files), so its singleton factory — and every database written through it —
 * was shared by all files in that worker. That cross-file leak intermittently
 * corrupted the canonical-storage and at-rest data-safety suites (plan 264
 * finding 4: 1–6 failures in about half of full `src/lib/studio` runs).
 *
 * This module is project source, so Vitest re-evaluates it for every test
 * file: importing it installs a factory that no other file can see, while
 * databases still persist across tests within the importing file. The
 * constructor globals mirror `/auto`'s set — tests spy on e.g.
 * `IDBObjectStore.prototype` and production modules read `IDBKeyRange`, so
 * defining only `indexedDB` is not enough.
 */
import {
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRecord,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
} from 'fake-indexeddb'

const IDB_GLOBALS: Record<string, unknown> = {
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRecord,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
}

for (const [name, value] of Object.entries(IDB_GLOBALS)) {
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
}
Object.defineProperty(globalThis, 'indexedDB', {
  value: new IDBFactory(),
  writable: true,
  configurable: true,
})
