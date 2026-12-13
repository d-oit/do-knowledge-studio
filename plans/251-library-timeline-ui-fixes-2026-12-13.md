# Plan 251 — Library and timeline UI bug fixes (#1337, #1338, #1339)

**Issues**: #1337, #1338, #1339 · **Status**: In review

## Context

Three verified Library/Timeline defects: with a query active the sort selector
offered Name/Updated/Created with no effect and ascending reversed relevance
(#1337); below the `lg` breakpoint the per-type property table hid every field
column, so custom-type values were invisible on narrow screens (#1338); and a
type filter that excluded every entry rendered the empty-corpus creation
prompt instead of naming the filter (#1339).

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | #1337 search ordering: explicit Relevance default independent of browse preferences, identical in lexical and semantic paths | Done | `library-ordering.ts` shares `sortEntitiesBy`; `useFilteredEntities(searchSortField?)` keeps BM25 rank order (never reversed) and applies an explicit field sort to the matches; `library-sort-controls.tsx` offers Relevance during queries, announces the active order via `role="status"`, and the direction toggle's accessible name states what activation will do (inert, with a reason, while relevance is active); clearing the query restores the prior browse sort |
| 2 | #1338 narrow-width property values | Done | `library-property-disclosure.tsx`: below `lg` each row offers a keyboard/touch disclosure (`aria-expanded`, 44px target) whose accessible name carries a set-count summary; the panel lists labeled values that wrap, distinguishing "Not set" from "Empty value"; clicks are stopped so they never bubble into the row's open action; `EntityPropertyTable` keeps disclosure state keyed by stable entity id and the virtualizer's ResizeObserver re-measures expanded rows; desktop columns unchanged |
| 3 | #1339 timeline filtered empty state | Done | `TimelineFilteredEmptyState` names the active type and offers "Clear type filter" (resets the shared filter via `setTypeFilter`); the creation prompt remains only for a genuinely empty corpus; a polite status region announces the refreshed marker count and focus moves to the clear action on transitions into the zero state (never on mount) |
| 4 | Verification | Done | See falsifiable exit criteria |

## Falsifiable exit criteria

- [x] `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`, and `pnpm run typecheck:e2e` exit 0 with zero warnings.
- [x] `pnpm run test` passes (307 files); `pnpm run build` exits 0 with zero warnings.
- [x] Targeted Playwright (chromium): `e2e/search-and-filter.spec.ts e2e/timeline.spec.ts e2e/responsive.spec.ts e2e/touch-targets.spec.ts e2e/library-virtualization.spec.ts` — 46 passed, 0 failed.
- [x] LESSON-041: each defect was re-injected and the new/changed tests were watched failing before the fix was restored — lexical reversal (5 selector/ordering tests failed), semantic reversal (1 test failed), disclosure removal (3 tests failed; a class-only injection was discarded because jsdom ignores CSS and it proved nothing), and timeline empty-state revert (2 tests failed).

## Notes

- `library-view.tsx` (492 LOC) and `library-entities.tsx` (495 LOC) stay under
  the 500-line cap by extracting `library-sort-controls.tsx` and
  `library-property-disclosure.tsx` instead of growing them.
- The `useFilteredEntities` change also fixes the right-panel/mobile-drawer
  search (`entity-search-panel.tsx`), which shares the hook and has no sort
  controls of its own; it now always shows highest-relevance first.
- The disclosure test seeds its own corpus in a separate `describe`: after a
  first load the canonical corpus lives in IndexedDB, so a second `seedStore`
  in the same context cannot win.
- All new user-facing copy lives in the `library`/`timeline` message scopes;
  the pre-existing advanced-filter constants in `library-view.tsx` are
  untouched debt, documented in the scope header.
