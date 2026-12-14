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
PR #1352 was the first push to `main` touching those paths since the
structural-E2E behavior landed, so the path had never been exercised on a
push: `pnpm install` (~1 min) + gate steps + Playwright install + E2E cannot
fit 15 minutes. The job log shows `✓ pnpm test passed` at 12:44 and
cancellation at 12:54 during E2E.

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
cancellation timestamp at exactly 15:00 after job start, inside the E2E
phase, with every earlier step green. After the fix, the next main CI run on
the fix commit must show the Quality Gate job completing (green) — that run
is the verification. Auto-release recovery (gate → ship → prepare success on
that commit) is the end-to-end exit criterion.

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Diagnose the cancelled main CI + failed auto-release on `7869d27c` | Done | Quality Gate job cancelled at its 15 min `timeout-minutes` mid-structural-E2E; auto-release correctly refused to ship without a green CI run |
| 2 | Raise the job budget; verify on the next main run | Done | `timeout-minutes: 55` with the cancelled-run citation; verification lands with the fix commit's own CI run |
