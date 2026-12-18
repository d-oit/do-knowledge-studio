# Plan 266 — Duplicate auto-close: honor disputes, protect linked PRs (#1384) (2026-12-18)

**Source**: issue #1384 — the scheduled `auto-close` job in
`.github/workflows/dedup-issues.yml` read one page of issue reactions and
comments, fell back to `updated_at` when the bot notice was missing, and
closed cross-referenced PRs: a dispute on page two or on the notice itself was
invisible, a relabel reused an expired grace window, and a PR that merely
mentioned the duplicate issue got closed.

## Evidence

- `reactions.listForIssue` / `issues.listComments` were called without
  `per_page`, so page 1 (30 items) was the whole world.
- `flaggedAt` fell back to `issue.updated_at`, and any bot notice — including
  one from an expired earlier cycle — restarted nothing but still drove the
  close decision.
- The job held `pull-requests: write` and closed every open PR found in
  `cross-referenced` events.

## Fix

- **Pagination**: issue reactions, comments/notices, and label events are
  fetched page by page (`per_page: 100`); a dispute on page two counts.
- **Current-cycle evidence**: the cycle starts at the most recent duplicate
  relabel or reopen; only a bot notice posted at/after that point may drive a
  close (`>=` on purpose — GitHub timestamps carry second precision and the
  bot posts its notice in the same second as the labeling). No notice for the
  current cycle → state unchanged, so a relabel genuinely starts a fresh
  3-day window.
- **Disputes**: a 👎 on the issue or on the cycle's notice itself skips the
  close.
- **Pre-write recheck**: state and label are re-fetched immediately before the
  close write; a concurrent reopen/relabel/dispute leaves the issue untouched.
- **API errors** are contained per issue: logged, state unchanged, remaining
  issues still checked.
- **PR protection**: the cross-reference close loop is deleted and the job's
  `pull-requests: write` is removed — linked PRs stay open for review.
- **Detect job**: the grace notice is posted once per duplicate-label cycle
  (cycle-aware `alreadyCommented` check), so a reopen/relabel produces a fresh
  notice and a fresh window instead of silently reusing the expired one.

## Verification (LESSON-041 fail-first)

- New `src/lib/__tests__/dedup-issues.test.ts` extracts the shipped inline
  step scripts from the committed YAML and executes them against a mocked
  GitHub client (no parallel reimplementation to drift): 17 tests covering
  close-once-with-zero-PR-writes, page-two and on-notice disputes, fresh
  window after relabel, missing notice, API-error containment, both pre-write
  rechecks, notice-on-page-two, detect-job fresh/duplicate notice, the
  rule-based jaccard fallback, and the permission/no-`pulls.*` structural
  invariants.
- Mutation proof 1: `DISPUTE_REACTION` made inert → both dispute tests failed.
- Mutation proof 2: `pull-requests: write` re-added → both permission
  invariants failed. Restored → 17/17 green.
- Review-driven regression (PR #1405): a transcription slip in the untouched
  rule-based step dropped `new Set(...)` around the jaccard union, so
  `union.size` was `undefined` and jaccard silently returned `NaN`. Pinned by
  a fail-first test that isolates the jaccard term (word-order-swapped titles
  where only jaccard crosses the 0.4 bar): it failed against the broken state
  and passes after restoring `new Set`.
- `yamllint` (line-length 120) and `actionlint` clean on the workflow.

## Close criteria

- [x] A dispute on page two or on the notice keeps the issue open (behavioral tests 2 and 3).
- [x] Relabeling starts a fresh three-day window; missing notices or API errors leave state unchanged (behavioral tests 4–6; detect-job tests 10–11).
- [x] An undisputed eligible issue closes once without changing linked PRs (behavioral test 1 asserts one close and zero recorded `pulls.*` calls).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Dispute-aware, cycle-aware, PR-safe auto-close + detect-side fresh notice, extract-and-run tested | Done | 17/17 vitest green, mutations proven to fail, yamllint/actionlint clean |
| 2 | PR #1405 review remediation | Done | High: restored `new Set` around the jaccard union (transcription slip made `union.size` undefined → NaN → jaccard silently dead), pinned by a fail-first jaccard-isolating test; Medium: recheck comment corrected — it claimed a dispute recheck `issues.get` does not perform (state+label only, per the issue) |
