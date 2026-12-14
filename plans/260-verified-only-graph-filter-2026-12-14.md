# Plan 260 — Verified-only graph filter toolbar toggle (2026-12-14)

**Issue**: GOAL.md "Not tracked here" (spec-optional per Plan 166) · **Status**: In review

## Context

`plans/GOAL.md` leaves "verified-only graph filtering" as a spec-optional item:
a graph toggle that, when on, shows only entities holding at least one claim
with `verification === 'verified'`. The building blocks already existed —
`GraphFilter.verifiedOnly` narrows `filterGraph` — but that facet lives behind
the Queries panel checkbox and is bypassed entirely whenever a composed query
is active (`evaluateGraphQuery` ignores the flat filter). There was no
always-visible control, and no way to layer verified-only on top of a query.

## Design

- `verifiedEntityIds(claims)` collects the owners of verified claims;
  `restrictGraphToVerified(graph, verifiedIds)` drops entities outside the set
  and keeps only claims and edges whose endpoints survived. Both are pure
  functions in `graph-query.ts`, composed on top of whichever pipeline ran
  (`filterGraph` or `evaluateGraphQuery`), so every upstream facet survives
  instead of being re-derived from `entity.links`.
- The toggle is **local component state in `graph-view.tsx`**, not a ui-slice
  field and not part of `GraphFilter`: saved views capture `filter`, so
  reusing the facet would silently persist the toggle into saved views, and
  the store would make it survive resets it should not. Like the flat filter
  and focus mode, a reload starts from the full graph.
- The toolbar button reuses `ToolbarBtn` (`min-h-touch`/`min-w-touch` 44px
  target, `aria-pressed`, native keyboard operability), copy in the graph i18n
  scope (`graph.verified.toggle` / `graph.verified.toggleHelp`).

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Composition helpers | Done | `verifiedEntityIds` + `restrictGraphToVerified` in `src/lib/studio/graph-query.ts`; existing exports untouched, so the OFF path is byte-identical |
| 2 | Toolbar surface | Done | `Verified only` toggle in `graph-toolbar.tsx` (default OFF, session-level local state), wired through `graph-view.tsx`'s `filtered` memo |
| 3 | Tests | Done | 6 unit tests for the composition (over facets and over a composed query), 3 component tests for the toggle wiring, 1 e2e case in `e2e/graph-queries.spec.ts` |
| 4 | Verification | Done | Gates green; LESSON-041 re-injections recorded below; targeted e2e 3/3 on chromium |

## Falsifiable exit criteria

- [x] `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
      `pnpm run test` (4107 studio + 119 core + 200 cli + 21 mcp tests), and
      `pnpm run build` exit 0 with zero warnings.
- [x] `./scripts/quality_gate.sh` exits 0 (all quality gates passed).
- [x] Targeted Playwright on chromium: 3/3 across `e2e/graph-queries.spec.ts`
      and `e2e/graph-comparison.spec.ts`, dev server on the default port.
- [x] Re-injected defects each fail their corresponding test before being
      restored (LESSON-041), see below.
- [x] Node/edge counts reflect the filtered set: the composition runs before
      placement, so the toolbar count and the canvas `aria-label` describe the
      same filtered graph as the Library's filtered-count semantics.
- [x] The toggle triggers no model downloads or remote calls: the composition
      path is pure local filtering; no AI/provider/network module is involved.

## LESSON-041 fail-first evidence

| Defect | Injection | Test that failed | Restored |
| --- | --- | --- | --- |
| Filter ignores verification status | `verifiedEntityIds` accepted every non-`unverified` claim | `graph-query.test.ts` "collects only the owners of verified claims, deduplicated" (1 failed / 24 passed) | restored |
| Toggle wiring ignores the toggle | `filtered` memo returned the base graph unconditionally | `graph-view.test.tsx` "narrows the canvas to verified entities when the toggle is on" + "restores the unfiltered canvas…" (2 failed / 26 passed; all pre-existing tests stayed green) | restored |
| Always-restrict with an empty set (accidental stronger injection) | `if (false) return base` fell through to the restrict call, breaking the OFF path | 8 `graph-view.test.tsx` tests incl. pre-existing OFF-path counts (0 nodes rendered) — proof the OFF path has its own regression coverage | restored |

## Notes

- The e2e case pins the seed-corpus numbers (3 verified entities / 2 kept
  connections; 0/0 when composed with a Note type filter whose only entity
  carries no verified claim; 8/12 with the toggle off) and flips the toggle
  with a real keyboard Enter to prove operability.
- Composition is deliberately additive: with the panel's `verifiedOnly` facet
  and the toolbar toggle both on, the result is the intersection (AND), and a
  composed query plus the toggle narrows the query result.
- Integration context for publication: this branch is based on the parent
  checkout's HEAD (no merge base with `origin/main` — do not rebase it from
  the worktree). No conflicts expected: all changes are additive to
  `graph-query.ts`, `graph-view.tsx`, `graph-toolbar.tsx`, `graph.ts`
  messages, and their test files.
