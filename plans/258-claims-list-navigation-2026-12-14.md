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
| 4 | Verification | Done | New unit suites (slice navigation, list component, review handoff, panel consume/reveal) + LESSON-041 re-injections; lint/typecheck/typecheck:test/test/build/quality gate green; targeted e2e run |

## Falsifiable exit criteria

- [ ] `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
      `pnpm run test`, and `pnpm run build` exit 0 with zero warnings.
- [ ] `./scripts/quality_gate.sh` exits 0.
- [ ] The claims list row count equals the live claim count when unfiltered,
      ignoring the library's entity search/type/tag filters (unit test).
- [ ] Re-injected defects each fail their corresponding test before being
      restored (LESSON-041): unconsumed pending claim target double-focuses on
      the next mount, a stale entity filter drops claim rows, a missing owner
      crashes the row, and the list count diverges from the Home stat.
- [ ] Targeted e2e (`home`, `timeline`, `search-and-filter`, plus a new
      `claims-list` spec) pass on chromium with no copy collisions.

## Notes

- Claims mode is session state: the list's filters and scroll live in the
  ui-slice (never persisted), so returning from the editor restores both.
- The handoff target is consumed once by the claims panel (the #1340
  one-shot pattern); the claims list acts on it on mount but only clears it
  when the claim can no longer be opened, so the panel always sees it.
- Deleting a target claim before navigation toasts a useful message instead
  of opening a blank editor.
