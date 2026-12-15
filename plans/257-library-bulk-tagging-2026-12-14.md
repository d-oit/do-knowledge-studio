# Plan 257 — Library multi-select and reversible bulk tagging (2026-12-14)

**Issues**: #1342 · **Status**: Done (feature merged in #1363; review remediation in #1364)

**Merged**: #1363 — squash `b1aa0a95` · **Remediation**: #1364

## Context

The Library rendered rows as open-the-editor targets only: filtering to a
subset and retagging many records meant opening them one by one. `commitEntities`
already supports a batched write under one history step, so the missing piece
is selection state, an action bar, and a commit path that is a no-op when
nothing would change.

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Pure planning + store | Done | `bulk-tagging.ts` plans one add/remove tag operation against a corpus snapshot (case-insensitive tag equality like entity merging, missing ids reported, `updatedAt` only on changed records); `applyBulkTagChange` re-plans against the live store at commit time and commits through `commitEntities` only when something changes; selection mode + selected-id Set on the ephemeral ui slice (never persisted) |
| 2 | Library surface | Done | Labelled 44px `Select records` toggle; per-row checkboxes on grid cards and both table paths (row click toggles, never opens; no nested buttons; name-cell open button i18n'd); bulk action bar with always-visible count + cancel, add/remove tag choice, explicit "selected vs all N filtered" scope, live "will affect N records" preview, one Apply; scope changes (query/filters/semantic mode) clear the selection while sorting and layout switches keep it |
| 3 | Verification | Done | New suites for the planner, the store action (one undo step, no history for no-ops), the bar/toggle, row selection incl. virtualized unmount survival; LESSON-041 re-injections recorded below; targeted e2e for the bar plus the four pre-existing specs |

## Falsifiable exit criteria

- [x] `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`, `pnpm run test`, and `pnpm run build` exit 0 with zero warnings.
- [x] `./scripts/quality_gate.sh` exits 0.
- [x] A no-op bulk commit creates no history entry (store test).
- [x] A tag add that collides case-insensitively skips instead of duplicating (planner test).
- [x] Selection survives virtualized unmount/remount and re-sorting; a query/filter change clears it (component tests).
- [x] Targeted e2e (feature): `library-bulk-tagging` (6/6), `search-and-filter` + `library-virtualization` + `responsive` + `touch-targets` (43/43) on chromium.

## LESSON-041 re-injections

Each defect was re-injected, observed failing against the new suites, then restored:

- Selection lost on scroll → per-row local checkbox state fails the
  virtualized-unmount survival test.
- Hidden items edited on filter change → removing the scope-clear effect fails
  the LibraryView query-change test.
- No-op batch creating history → unconditional commit fails the
  "no history entry for a no-op batch" store test.
- Case-mismatched tag creating duplicates → exact-case add comparison fails
  the planner skip test.

## Post-merge review (#1364)

A fresh review of the merged code found three defects. #1364 fixes them
(commit `920a6b90`):

- `normalizeBulkTag` strips one leading `#`, matching the entity editor, so
  `#research` no longer creates a near-duplicate beside `research`.
- `indexEntitiesById` plus a memoized index in the action bar: the live
  preview no longer scans the corpus per selected id.
- Reset and import clear the bulk selection and exit selection mode; delete
  and merge remove only the affected id; a failed import restores the prior
  selection.

Ten unit/component tests cover the fixes, including scope clearing for the
type, description-only, and semantic filters. The planner and bar tests spy on
`find` and fail if the per-id scan returns; the selection lifecycle tests fail
with the slice changes reverted.

Two e2e cases were added to `library-bulk-tagging.spec.ts`: one undo reverses a
24-record bulk apply and redo restores it, and a no-op apply announces "No
records changed" and consumes no undo step. The review VM cannot launch
Chromium (missing `libglib-2.0.so.0` and no passwordless sudo to install it),
so CI is the first run; `typecheck:e2e` covers the spec's types.
