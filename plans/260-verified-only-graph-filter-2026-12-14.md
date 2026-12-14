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
## Experiment record (issue #1266 — 100x-engineer-skill bounded trial)

This feature was the experiment vehicle: it was built first through the
repository's normal workflow (baseline arm), then the external
[100x-engineer-skill](https://github.com/DeadInternetStudios/100x-engineer-skill)
v0.1.8 tooling was run over the finished work (100x arm). All 100x output is
advisory evidence, verified independently; nothing from it was adopted into the
shipped change, and no CI or runtime dependency was added.

### Baseline arm (repository workflow)

- Wall-clock ≈ 50 min, ≈ 40 tool calls. Defects found by the workflow's own
  gates: composition fixtures that could not keep any edge (disputed-only
  second fixture); `as const` query literal failing `typecheck:test`.
- False positives dismissed with evidence: bare `markdownlint` defaults
  (MD013/MD056/MD060 are disabled by the repo's own config — repo-config run
  green); vitest `[error] ai:` log lines that are test-asserted emissions.
- Review pass (code-review-assistant): 11 files, no P1/P2.

### 100x arm (exact commands, from a read-only clone at /tmp, no global install)

| Command | Result |
| --- | --- |
| `node bin/100x.mjs init` | Created `.100x/` run scaffolding, detected node/next/vercel stack. |
| `node bin/100x.mjs prompt` (3 iterations) | The checker rejected the prompt twice for missing sections and once for a duplicate `## Do not`; export succeeded only after the sections were complete. The checker's section list is a useful discipline. |
| `node bin/100x.mjs browsers` | Installed its own pinned Playwright 1.65.1 + Chromium into `~/.100x` (the project's Playwright was not found by its resolver). |
| `node bin/100x.mjs shots 'http://localhost:3000/#/graph' --label build --matrix standard` | 6 viewports × 6 states, 1,186 elements, 44 s: **1 broken, 49 weak**. Broken: phone 390×844 could not open `#/graph` within 20 s — disputed as a harness artifact (the repo's own `responsive.spec.ts` passes at 390 px on the same build); the weak findings are overwhelmingly known a11y categories the repository already gates (`touch-targets.spec.ts`, label-size rules, skip-link). |
| `node bin/100x.mjs brief` / `review-call` | Wrote a 139-line reviewer brief; then refused: **"No judge is chosen yet"** — the second-model judge requires an external provider configuration this environment does not have. |
| `node bin/100x.mjs finish` | Refused after all non-judge fields were set. Remaining blockers, verbatim: 3 polish passes "each with its judge", `review.status`, must-not-break record, verification-ledger entries, and the 4 asks closed through its own evidence ledger. Every remaining item is judge- or ledger-bound. |

### Comparison

| Dimension | Baseline arm | 100x arm |
| --- | --- | --- |
| Actionable visual defects found | a11y/responsive caught by existing specs pre-merge | 1 disputed broken (harness artifact), 49 weak duplicating existing gates |
| False positives | 2 dismissed with evidence | 1 disputed broken finding |
| Independent review | code-review pass (same-model, checklist-driven) | **unavailable** — judge needs an external model provider |
| Elapsed / cost | ≈ 50 min, ≈ 40 tool calls, no extra downloads | ≈ 20 tool calls + a second Playwright/Chromium download (~hundreds of MB) into `~/.100x` |
| Regressions / missed criteria | none (gates green) | n/a (no code change flowed from the 100x arm) |

### Decision: **stop the experiment (no-go)**

The claimed incremental value of 100x — an independent second-model judge over
screens and code — is exactly the part this environment cannot run (no judge
provider), and `100x finish` structurally refuses to certify a run without it.
What did run (the mechanical screenshot matrix) duplicates checks the
repository already enforces with stricter, test-enforced versions, and its one
broken finding was a harness artifact. Re-evaluate only if a judge provider
becomes available for a future bounded trial; until then the existing workflow
(gates + code-review pass + targeted e2e) stays unchanged, per the issue's
guardrails. No 100x artifacts are committed: `.100x/` remains untracked
ephemeral output.
