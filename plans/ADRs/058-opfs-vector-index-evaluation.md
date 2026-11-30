# ADR 058: OPFS-Backed Binary Persistence for the Vector Index (Evaluation)

**Status**: Proposed — evaluation recorded (2026-11-30, issue #1216).
**Related**: ADR 046 (IndexedDB canonical persistence), ADR 048 (at-rest
encryption), `src/lib/search/semantic-cache.ts`,
`src/lib/search/vector-store.ts`, `src/lib/search/semantic-budget.ts`,
`src/lib/search/search-worker.ts`.

## Context

The semantic vector index persists in IndexedDB (`dks-semantic-cache`) as
serialized `{ id, vector: number[] }` objects. IndexedDB structured-clones
every entry, which is expensive for large float arrays. The 2026 local-first
pattern for this access shape is a contiguous `Float32Array` packed into a
single binary file in OPFS (`navigator.storage.getDirectory()`), read and
written positionally, rebuilt incrementally from content-hash digests.

## Measurements (2026-11-30, fake-embedding bench)

`vitest.bench.config.ts` + `vector-store.bench.test.ts` (8-dim fake vectors,
isolates index overhead from model inference):

| corpus | cold | warm | single edit |
|---|---|---|---|
| 1k docs | 33 ms | 5 ms | 9 ms |
| 5k docs | 95 ms | 19 ms | 42 ms |
| 10k docs | 134 ms | 26 ms | 80 ms |

At the real 384-dim width, 10k documents need
`10_000 × 384 × 4 ≈ 15.4 MB` for vectors plus document text — inside the
64 MB `SEMANTIC_INDEX_MAX_BYTES` budget, but as thousands of structured-clone
objects rather than one buffer scan.

## Browser support (MDN, official)

- OPFS (`StorageManager.getDirectory()`): Baseline Widely available, all
  major browsers since March 2023 (Chrome 86, Edge 86, Safari 15.2,
  Firefox 111). Secure context only; available in Web Workers.
  Sources: `developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system`,
  `.../StorageManager/getDirectory`.
- `createSyncAccessHandle()` / `FileSystemSyncAccessHandle`: Baseline Widely
  available since March 2023, **dedicated Web Workers only** (exclusive file
  lock until closed).
  Sources: `developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createSyncAccessHandle`,
  `.../FileSystemSyncAccessHandle`.

Caveat from MDN: `getDirectory()` throws `SecurityError`/`UnknownError` in
some browsers in private browsing mode — the IDB path must remain the
fallback regardless.

## Blockers to a dual-mode store

1. **Worker placement.** Sync access handles only exist in a dedicated
   worker, but semantic embedding deliberately runs on the main thread:
   the worker's dynamic `import('@huggingface/transformers')` never resolves
   under this repo's Turbopack module-worker bundling
   (`src/lib/search/search-worker.ts`). OPFS-in-worker presumes the worker
   question is solved first.
2. **Eviction ordering.** The issue requires the `navigator.storage.persist()`
   work to land first so eviction semantics are controlled.
3. **Derived data, not canonical.** The cache is rebuildable (dropped on lock
   per ADR 048, fingerprinted by model + preprocessing + corpus digest), so a
   layout change is safe but also low-urgency: worst case today is slower
   restore, never data loss.

## Decision

**Defer implementation.** Keep IndexedDB as the vector-index store. If a
dual-mode store (OPFS primary, IDB fallback) is built later, it reuses the
existing `vector-store` interface, extends the model fingerprint with a layout
version (vectors never cross layouts), and keeps the IDB path for private
mode and unsupported workers. Revisit after worker placement and
`navigator.storage.persist()` are resolved.

## Consequences

- No code change in this decision; no migration, no fingerprint change.
- The bench numbers above are the baseline a future OPFS spike must beat.
- Private-mode IDB fallback remains required even after OPFS lands.
