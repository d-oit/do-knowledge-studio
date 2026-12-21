# Plan 273 — Gate canonical writes until store hydration finishes (2026-12-21)

Status: **Done** (follow-up to [Plan 272](272-view-hash-reload-overwrites-corpus-2026-12-21.md))

## Problem

Plan 272 stopped `startViewHashSync` from writing seed state before hydration.
Any other startup caller that acts on seed state before persist finishes
reading storage can still call `setState` → persist `setItem` → canonical
write. That seed-state write lands over the stored IndexedDB record.

## Fix

- `src/lib/studio/hydration-guard.ts` owns the pre-hydration write gate:
  `beginStoreHydration()`, `endStoreHydration()`, `isStoreHydrationPending()`
  and a once-per-hydration warning latch.
- `src/lib/studio/store.ts` arms the gate before the store is created (persist
  starts hydrating inside `create`). It releases the gate in `merge`'s
  `finally`, once stored state or a refusal latch is in place. It also releases
  the gate on a failed rehydrate callback, and re-arms it on
  `persist.onHydrate` for manual rehydrates such as workspace unlock. Releasing
  in `merge` still blocks every pre-hydration startup write, while zustand's
  own post-migration write and later edits can persist.
- `clearStorage` cancels an in-flight hydration without calling any hydration
  hook, so the store wraps it to release the gate before clearing.
- `src/lib/studio/canonical-storage-write.ts` refuses a write in
  `launchCanonicalWrite` while the gate is pending, before `setRetryEnvelope`,
  so the refused write cannot become the retry target. It returns
  `{ ok: false, verified: false, error: HYDRATION_PENDING_WRITE_ERROR }` (one
  exported constant) and leaves the storage status unchanged. Loading is not
  a write failure, so no retry banner appears.

## Regression tests

- `src/lib/studio/canonical-storage-write.test.ts`: pending hydration refuses
  `persistCanonicalEnvelope`, `retryCanonicalPersist` and the legacy route,
  leaves the stored record untouched and status at `indexeddb`; after release,
  the next write lands.
- `src/lib/studio/hydration-write-guard.test.ts`: holds real store hydration
  after its IndexedDB read, calls `setView` on seed state, and proves the stored
  2-entity / 1-claim corpus survives; after hydration, writes land and keep it.
  Also covers a manual rehydrate (gate re-armed until finish), a migrated v1
  envelope persisted at `CURRENT_SCHEMA_VERSION` (the release-in-`merge`
  timing), and `clearStorage` cancellation releasing the gate.
- Shared fixture/held-hydration helpers live in
  `src/lib/studio/hydration-reload-test-helpers.ts`; the reload tests disable
  `BroadcastChannel` because a stale cross-tab instance from another test in
  the same worker could else write into the current fake IndexedDB.
- Fail-first mutations: bypassing the gate check fails both original new tests
  (2/7 failed); removing the `merge` release fails the migration test; removing
  the `onHydrate` registration fails the manual-rehydrate test; removing the
  `clearStorage` release fails the cancellation test. Restored, all pass.

## Verification

- `pnpm exec vitest run src/lib/studio`: 92 files / 1,163 tests passed in two
  consecutive full runs; plus store-dependent component tests
  (`storage-status-banner`, `use-auto-backup`, `quick-capture-panel`): 95 files
  / 1,180 tests passed.
- `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
  `pnpm run docs:check`, and markdownlint on this plan: pass with zero
  warnings.
- No browser or E2E run: the guard is covered by the held-hydration store test
  with the real canonical IndexedDB adapter.
