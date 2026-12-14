# Plan 258 — Filterable claims list with exact-claim navigation (2026-12-14)

**Issues**: #1343 (Home Claims/Verified open a filterable one-row-per-claim
list and jump to the exact claim) · **Status**: In progress

## Context

On main, all three Home stat cards route to `setView('library')`, so Claims and
Verified open the same entity grid; timeline claim markers and the claim-review
panel only open the owning note. There is no way to see every claim in one
place or to land on a specific claim inside its note.

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Store navigation state | Done | Ephemeral ui-slice fields `libraryClaimsMode`, `claimsListQuery`, `claimsListStatus`, `claimsListEntityId`, `claimsListScrollTop`, `pendingClaimTarget` plus `openClaimsList({status?,entityId?,claimId?})`, `exitClaimsList`, `returnToClaimsList`, `openClaimInEditor`, and per-field setters; `setView('library')` exits claims mode so generic library entry stays entity browsing |
| 2 | Claims list surface | Done | New `library-claims-list.tsx`: one row per live claim (owner note name, statement, verification badge, confidence, source), statement-text and verification-state filters, owner-filter chip, distinct empty/no-match states, missing-owner labeled state with a useful toast, scroll position saved/restored through the store; library-view.tsx gains one early return |
| 3 | Entry points | Done | Home Claims/Verified cards call `openClaimsList()` / `openClaimsList({status:'verified'})` (labels localized in home scope); timeline claim markers and claim-review rows hand off via `openClaimsList({claimId})`; the claims list's mount handoff opens the owning note, and the editor claims panel consumes `pendingClaimTarget` once to reveal/focus the exact claim, with a Back-to-claims-list affordance while claims mode is active |
| 4 | Verification | Done | New unit suites (slice navigation, list component, review handoff, panel consume/reveal) + LESSON-041 re-injections recorded below; lint/typecheck/typecheck:test/test/build/quality gate green; targeted e2e green |

## Falsifiable exit criteria

- [x] `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
      `pnpm run test`, and `pnpm run build` exit 0 with zero warnings
      (4071 vitest tests + workspace packages green).
- [x] `./scripts/quality_gate.sh` exits 0 (rerun on the final tree).
- [x] The claims list row count equals the live claim count when unfiltered,
      ignoring the library's entity search/type/tag filters (unit test).
- [x] Re-injected defects each fail their corresponding test before being
      restored (LESSON-041), see below.
- [x] Targeted e2e passes on chromium: 31/31 across `home` (10), `timeline`
      (3), `search-and-filter` (11), and the new `claims-list` (7), run at
      `e2e_exit=0`; no copy collisions with the other specs (grep evidence +
      the pre-run caught two strict-mode ambiguities inside the new spec
      itself, fixed by exact-match and row-scoped assertions).

## LESSON-041 fail-first evidence

| Defect | Injection | Test that failed | Restored |
| --- | --- | --- | --- |
| Target not consumed → double-focus on next mount | Removed `clearPendingClaimTarget()` from the panel's consume branch | `editor-claims-panel.test.tsx` "reveals and focuses the targeted claim row, consuming the target once" (1 failed / 29 passed) | `f6eb2a70` state |
| Stale entity filter drops claim rows | Rows filtered by the owner's entity `typeFilter` | `library-claims-list.test.tsx` "renders one row per live claim, ignoring entity filters entirely" (1 failed / 13 passed) | restored |
| Missing-owner crash | Unguarded `entityNames.get(...)!.name` in the row | 3 tests failed ("labels a claim whose owner note no longer exists…" among them) | restored |
| Counts diverge from list rows | Badge rendered `claims.length` instead of `rows.length` | "narrows rows by statement text" after the test was strengthened to pin the badge to the rendered row count (1 failed / 13 passed) | restored |

## Notes

- `setView('library')` ends the session so the sidebar and Home "View all"
  always open entity browsing; `resetStore` clears the session fields so a
  reset never resurrects claims mode or a focus target.
- `openClaimsList({claimId})` scopes the list to the claim's owner note; the
  handoff hop runs in a layout effect on the list's mount, so timeline and
  review entries land directly on the claim without a painted library frame.
- Scroll save/restore walks to the shell's view scroller; jsdom has no
  layout, so the unit suite covers the store round-trip and the e2e covers
  the flow, not the exact pixels.
- Integration context for publication: this branch is based on the parent
  checkout's HEAD (no merge base with `origin/main` — do not rebase it from
  the worktree). PR #1363 (bulk tagging) landed on `main` while this branch
  was in flight and restructured `library-view.tsx` (advanced filters and
  selection UI extracted; the `LibraryFooter` that this plan moved to
  `library-footer.tsx` is still inline there). Conflicts on integration are
  expected only in `library-view.tsx` imports/constants, the additive
  `ui-slice.ts`/`store-types.ts` blocks, and the additive `library.ts`
  messages; `library-entities.tsx` and the selection code are untouched.
- Pre-existing follow-up (not this issue): `claim-review-panel.tsx` falls
  back to the hardcoded string `'Unknown entity'` instead of a message key.

## Notes

- Claims mode is session state: the list's filters and scroll live in the
  ui-slice (never persisted), so returning from the editor restores both.
- The handoff target is consumed once by the claims panel (the #1340
  one-shot pattern); the claims list acts on it on mount but only clears it
  when the claim can no longer be opened, so the panel always sees it.
- Deleting a target claim before navigation toasts a useful message instead
  of opening a blank editor.
