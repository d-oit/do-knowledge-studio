# Plan 256 — CI Quality Gate job timeout can't cover its own structural-E2E path (2026-12-14)

**Source**: after merging community PR #1352 (saved-searches integration) as
squash `7869d27c`, `main`'s CI Quality Gate job was **cancelled** at exactly
~15 minutes ([run 49288185559](https://github.com/d-oit/do-knowledge-studio/actions/runs/49288185559),
mid-E2E: "The operation was canceled"), which failed auto-release's gate
("Require a green CI run for this exact commit") and skipped ship/prepare.

## Root cause

The CI `quality-gate` job (`ci-and-labels.yml`) had `timeout-minutes: 15`,
budgeted for the gate's lint/typecheck/test steps. But the gate's structural
change detection (`scripts/lib/language-checks.sh`, `STRUCTURAL_RE` —
`src/lib/studio/slices/*`, `store.ts`, `schema.ts`, hydration, migrations, …)
makes the gate additionally install Playwright chromium+webkit
(`--with-deps`) and run the full `pnpm run test:e2e` suite inside the job.
**Correction (post-merge review)**: this was not a novel path — the identical
~15-minute cancellation is recurring. Known occurrences, every one a
Quality Gate job cancelled at ~15m15s on a structural push, each also
failing auto-release's green-CI gate: run 48275135448 (`c889ceeb`,
2026-12-09 — earliest known), 49101512846 (`2b14f62d`), 49127091099
(`ebf9db38`), 49152179007 (`b64bb590`), 49161977146 (`f304e834`), and
49288185559 (`7869d27c`) — six red-on-main events over 2026-12-09→14 that
went undiagnosed as one root cause. `pnpm install` (~1 min) + gate steps +
Playwright install + E2E simply cannot fit 15 minutes; the
49288185559 job log shows `✓ pnpm test passed` at 12:44 and cancellation at
12:54 during E2E.

The PR-side runs never hit it because PR E2E runs in the separate
`e2e-tests` job (`timeout-minutes: 55`); the gate's internal E2E still ran on
the PR but the PR tree's job happened to fit — main's full-diff path did not.

## Fix

`quality-gate.timeout-minutes`: 15 → **55**, matching the `e2e-tests` job's
budget, with a comment citing the cancelled run. No behavior change otherwise:
the gate still runs its structural-E2E path; it now has the headroom to
finish it.

## Evidence (LESSON-041)

The defect is a budget, not logic: run 49288185559's job log shows the
cancellation timestamp at ~15:00 after job start, inside the E2E phase, with
every earlier step green.

**Correction (post-merge review)**: the fix commit's own CI run
(49292548235) had Quality Gate fail at ~5 min on a `pnpm test` flake
(IndexedDB errors) — a test failure, not a timeout, so it did not verify the
budget. The structural-E2E verification landed on the later main runs for
`7a5dbde8` (run 49325787073) and `b17e1180` (run 49370549517): each completed
the full gate including structural E2E green in ~35 minutes. 55 minutes
against a ~35-minute worst case leaves one flaky retry wave of headroom
(~45 min per the 2026-12-04 sweep precedent), mirroring the accepted risk on
the `e2e-tests` job.

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Diagnose the cancelled main CI + failed auto-release on `7869d27c` | Done | Quality Gate job cancelled at its 15 min `timeout-minutes` mid-structural-E2E; auto-release correctly refused to ship without a green CI run. Correction: recurring since 2026-12-09 (six occurrences, see below) |
| 2 | Raise the job budget; verify under the real structural-E2E workload | Done | `timeout-minutes: 55`; verified by main runs 49325787073 (`7a5dbde8`) and 49370549517 (`b17e1180`) completing the gate incl. structural E2E green in ~35 min |
