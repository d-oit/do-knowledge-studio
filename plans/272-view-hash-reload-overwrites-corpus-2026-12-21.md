# Plan 272 — View-hash reload overwrites canonical corpus with seed state (2026-12-21)

Status: **Open** (follow-up from plan 271 / issue #1395 browser shadow check)

**Found during**: plan 271's production-build browser shadow/canary check
(#1395 / PR #1418). Production code was not changed by #1395 (test-only
diff); this record files
the pre-existing defect instead of fixing it out of scope.

## Reproduction

1. Serve the production build (`pnpm run build`, `next start`) on `/`.
2. Import a 250-entity / 125-claim JSON corpus through Export → JSON import.
   IndexedDB `dks-canonical/state/studio-corpus` holds 250 entities / 125
   claims.
3. Navigate to Export (`/#/export`) and reload the page.
4. Observed after reload: the IndexedDB record holds the 8-entity / 5-claim
   seed state (`first: e1`), metadata says `entityCount: 8`, while the
   in-memory Library still shows the imported 250 entities (hydration read the
   250 before the seed write landed). Reload at `/` (no hash) keeps 250
   entities and the export fingerprint matches the baseline, so the trigger is
   the view hash.

## Mechanism (code read)

- `startViewHashSync` calls `applyHash()` synchronously at mount, before
  persist hydration finishes (`src/lib/studio/view-hash-sync.ts:38`).
- With `#/export` and the seed initial `currentView: 'home'`, `applyHash()`
  calls `state.setView('export')` (`view-hash-sync.ts:23-24`).
- `setView` writes `currentView` through zustand persist
  (`src/lib/studio/slices/ui-slice.ts:122-128`); `partializePersistedState`
  includes every persisted field (`src/lib/studio/hydration.ts:164-185`), so
  the pre-hydration `setState` enqueues the entire seed state as a canonical
  write.
- That seed write lands in IndexedDB over the stored 250-entity record (the
  browser samples showed IDB at 8 from the first post-reload read for >2.8 s)
  while hydration memory keeps the earlier read of 250. A later hash reload
  would hydrate the seed and lose the imported corpus.

## Close criteria

- [ ] Reloading at `#/<view>` with an imported/edited corpus keeps IndexedDB
  entity/claim counts and the exported fingerprint (`node
  scripts/corpus-fingerprint.mjs --expect`).
- [ ] Deep-link precedence (ADR 037) still works without a pre-hydration
  persisted write; a regression test covers hash + reload with a stored corpus.
- [ ] Re-check under a real browser (root reload and view-hash reload).
