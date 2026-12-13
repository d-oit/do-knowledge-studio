# Plan 249 — PRODUCT.md feature-status ↔ ADR status guard (2026-12-13)

**Source**: Plan 236 finding #5 — `docs:check` passed while PRODUCT.md called
shipped at-rest encryption a prototype (finding #4, fixed there), because
`scripts/check-doc-consistency.mjs` never cross-checked the "## Feature status"
section against the ADR records it cites. No tracked issue.
**Goal**: a shipped feature can no longer be documented as unshipped (or the
mirror drift) without `pnpm run docs:check` failing.

## Blast radius

Low. One new scripts/lib module, a section move out of
`scripts/check-doc-consistency.mjs` (which was already over the 500-LOC rule at
513 lines — the move brings it to ~420), a header-doc line, and plan/bookkeeping
records. No app code, no persistence, no CI change. Depth: docs-level
(Evaluate only).

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Cross-check PRODUCT.md "## Feature status" bullets against cited ADRs | Done | See below |
| 2 | Extract ADR register + plan-reference checks into `scripts/lib/adr-consistency.mjs` | Done | `check-doc-consistency.mjs` 513 → 418 LOC (was already over the 500 rule) |
| 3 | LESSON-041 verification | Done | Injected defect fails; restored tree green |
| 4 | Bookkeeping: GOAL.md items 5 (ws advisory) and 8 (guard gap) | Done | See "GOAL.md truth fixes" |
| 5 | PR-review fix (PR Lens #1347): inline status word paired with its own citation | Done | Single `matchAll` over `ADR NNN (word)?`; a line citing two ADRs compares each word against its own record (was: first inline word vs every citation's record) |

## Check design (wave 1)

For every dash bullet in PRODUCT.md's `## Feature status` section:

1. Every `ADR NNN` citation must resolve to a record under `plans/ADRs/`
   (missing citation → fail).
2. The bullet's bold lead claim word is compared against the record's status
   word (`adrStatusLine`/`statusWord`, same vocabulary as the register check):
   - unshipped claim (`prototype`/`proposed`/`planned`) + ADR status
     `accepted`/`implemented` → fail (the exact Plan 236 drift);
   - shipped claim (`implemented`/`shipped`/`live`) + ADR status
     `rejected`/`superseded`/`proposed` → fail.
3. An inline assertion `ADR NNN <StatusWord>` is compared against the record's
   real status whenever the word is a known status (so ordinary prose like
   "ADR 052 review" cannot false-positive).

Other bullets ("Deferred", free text) are not compared — the guard only flags
clear contradictions, not prose style.

## Wave 3 evidence (LESSON-041: a test you have not seen fail is not evidence)

- Injected `- **Prototype (not wired in)**: at-rest encryption …` → guard exits 1
  with `PRODUCT.md feature status says "prototype" but ADR 048 says "accepted"`.
- Injected `… (ADR 048 Proposed, Plan 214)` → guard exits 1 with
  `PRODUCT.md feature status calls ADR 048 "proposed" but the record says "accepted"`.
  (First run of this case passed — `KNOWN_ADR_STATUSES` was missing
  `proposed`; fixed before any commit.)
- Restored tree → `pnpm run docs:check` green.

## GOAL.md truth fixes (wave 4)

- **Item 5 (`ws` advisory GHSA-37g9-w4hg-h9qr) was already resolved on
  `main`**: override `"ws@<8.23.0": ^8.23.1` shipped in the PR #1248 squash
  commit (commit 1b39cb93), `pnpm audit --audit-level=high` passes locally
  ("No known vulnerabilities found"), and the Security Scan workflow is green
  on `main` (scheduled run 49110389690, 2026-12-13). The GOAL list predates
  the fix; item marked resolved, not re-implemented.
- **Item 8 (this plan)** marked resolved with this record.

## Falsifiable exit criteria

- [x] `node scripts/check-doc-consistency.mjs` exits 0 on the clean tree.
- [x] Both injected drifts (prototype claim, inline status mismatch) exit 1
      with a message naming PRODUCT.md and the ADR record.
- [x] `pnpm run lint` green; `scripts/check-doc-consistency.mjs` ≤ 500 LOC.
- [x] `plans/INDEX.md` carries this record; GOAL.md items 5 and 8 updated.
