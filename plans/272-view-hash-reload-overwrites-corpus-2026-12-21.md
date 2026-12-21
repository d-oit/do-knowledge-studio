# Plan 272 — View-hash reload overwrites canonical corpus with seed state (2026-12-21)

Status: **Done** (fixed in PR #1419, follow-up to #1395 / PR #1418)

**Found during**: plan 271's production-build browser shadow/canary check
(#1395 / PR #1418). Production code was not changed by #1395 (test-only
diff); this record filed the pre-existing defect instead of fixing it out of
scope. The follow-up fix is in PR #1419.

## Reproduction

1. Serve the production build (`pnpm run build`, `next start`) on `/`.
2. Import a 250-entity / 125-claim JSON corpus through Export → JSON import.
   IndexedDB `dks-canonical/state/studio-corpus` holds 250 entities / 125
   claims.
3. Navigate to Export (`/#/export`) and reload the page.
4. Observed before the fix: the IndexedDB record holds the 8-entity / 5-claim
   seed state (`first: e1`), metadata says `entityCount: 8`, while the
   in-memory Library still shows the imported 250 entities (hydration read the
   250 before the seed write landed). Reload at `/` (no hash) keeps 250
   entities and the export fingerprint matches the baseline, so the trigger is
   the view hash.

## Mechanism (code read)

- `startViewHashSync` called `applyHash()` synchronously at mount, before
  persist hydration finished (`src/lib/studio/view-hash-sync.ts`).
- With `#/export` and the seed initial `currentView: 'home'`, `applyHash()`
  called `state.setView('export')`.
- `setView` writes `currentView` through zustand persist
  (`src/lib/studio/slices/ui-slice.ts`); `partializePersistedState` includes
  every persisted field (`src/lib/studio/hydration.ts`), so the pre-hydration
  `setState` enqueued the entire seed state as a canonical write.
- That seed write landed in IndexedDB over the stored 250-entity record (the
  browser samples showed IDB at 8 from the first post-reload read for >2.8 s)
  while hydration memory kept the earlier read of 250. A later hash reload
  would hydrate the seed and lose the imported corpus.

## Fix (PR #1419)

- `startViewHashSync` now applies the initial hash only when
  `persist.hasHydrated()` is true. `onFinishHydration` still applies the deep
  link once hydration finishes, so ADR 037 deep-link precedence is preserved
  after the stored corpus and view are in memory.
- No pre-hydration `setView` runs, so zustand no longer queues a seed-state
  canonical write over IndexedDB.

## Regression tests

- Added `src/lib/studio/view-hash-reload.test.ts` (2 tests) with a real
  canonical IndexedDB record and hydration held after its storage read:
  - Reload at the stored view hash (`#/export`) keeps the 2-entity / 1-claim
    stored corpus in IndexedDB and memory.
  - Reload at a different deep-link hash (`#/graph`, stored view `library`)
    applies the deep link after hydration without writing seed state first, and
    the final durable record keeps the stored corpus with view `graph`.
- Extended `src/lib/studio/view-hash-sync.test.ts` with a test that no `setView`
  or persisted write occurs before hydration and the deep link applies after
  hydration.
- Fail-first mutation: replacing the hydration guard with the old
  unconditional `applyHash()` fails 3 assertions — both stored-corpus reload
  tests see seed entities `e1`…`e8` in IndexedDB, and the unit test sees the
  view change before hydration. Restored: 11/11 target tests pass.
- Added `e2e/view-hash-reload.spec.ts`: imports a 10-entity / 4-claim JSON
  corpus through Export, reloads at `#/export` while persist hydration is held
  after the IndexedDB read event, and asserts the IndexedDB entities, claims,
  view, and export fingerprint (`scripts/corpus-fingerprint.mjs --stdin`) match
  the pre-reload baseline.
  - E2E fail-first mutation: removing the hydration guard fails the spec with
    seed entities `e1`…`e8` (8 instead of 10) in IndexedDB. Restored: chromium
    project passes.

## Verification (PR #1419)

- `pnpm exec vitest run src/lib/studio`: 91 files / 1,158 tests passed.
- Full `pnpm run test`: root 329 files passed / 1 skipped (4,308 tests passed /
  4 skipped), plus `dks-core` 13/129, `dks-cli` 15/201, `dks-mcp` 4/23.
- `pnpm run lint`, `typecheck`, `typecheck:test`, `typecheck:e2e`, `build`,
  `docs:check`, markdownlint, and file-size gate passed.
- `pnpm exec eslint e2e/view-hash-reload.spec.ts` passed; targeted Playwright
  run `pnpm exec playwright test e2e/view-hash-reload.spec.ts --project=chromium`
  passed (1/1). Chromium was launched with a locally extracted shared-library
  sysroot because the sandbox image lacks the browser libraries; the other
  Playwright projects run in CI.
- Production-build browser shadow/canary (cloud Chromium; local Playwright
  could not launch without extracted browser libraries):
  imported 250 entities / 125 claims via Export → JSON import; baseline export
  fingerprint `4f1ab9beb68b80a9c4236a4595528ed2a26c417f117d07b007e5bde032c1aba5`.
  - Reload at `#/export`: IndexedDB kept 250/125; export fingerprint matched.
  - Root reload at `/`: IndexedDB kept 250/125; export fingerprint matched.
  - Reload at `#/graph`: deep link applied (`currentView: graph`); IndexedDB
    kept 250/125.

## Close criteria

- [x] Reloading at `#/<view>` with an imported/edited corpus keeps IndexedDB
  entity/claim counts and the exported fingerprint (`node
  scripts/corpus-fingerprint.mjs --expect`).
- [x] Deep-link precedence (ADR 037) still works without a pre-hydration
  persisted write; regression tests cover hash + reload with a stored corpus.
- [x] Re-check under a real browser (root reload and view-hash reload).
