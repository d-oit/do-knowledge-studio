# Plan 259 — Docs-only main pushes produce no CI run, so auto-release always fails on them (2026-12-15)

**Source**: after merging PR #1374 (docs-only Plan 256 record correction,
`24df9ebc`), main's auto-release failed: "no CI run appeared for `24df9ebc…`
within 5 minutes; nothing is proven". Investigation showed **zero** CI runs
exist for that commit.

## Root cause

`ci-and-labels.yml`'s `on.push` carries a `paths-ignore` list including
`**.md` and `docs/**`. A push touching only those paths never triggers the CI
workflow, so no CI run exists for the SHA. But auto-release's gate (ADR-level
fail-closed policy, Plans 158/165) requires a **green CI run for the exact
pushed SHA** before shipping — "nothing is proven" otherwise. The two
policies contradict: every docs-only main push (Plan 253's #1357, Plan 256's
#1361 was code so it ran, this record correction #1374) fails auto-release.
The gate behaved correctly; the trigger filter broke the invariant it
depends on.

## Fix

Remove the `paths-ignore` block from the push trigger. The `changes` job
already computes what to run per push: a docs-only push now runs Detect
Changes, skips every code job, and the run **concludes green** — restoring
the "every main push has a green CI run" invariant auto-release requires,
without weakening the gate. Cost is one ~10 s job on docs pushes; no
deployment budget impact (CI never deploys; LESSON-048/049 concern Vercel).

## Evidence (LESSON-041)

- `gh run list --commit 24df9ebc` returns **0 runs**; the auto-release gate
  log for that SHA ends with "no CI run appeared … within 5 minutes; nothing
  is proven" (exit 1).
- The fix's own PR push (which touches a workflow file, not an ignored path)
  produces a CI run; its merge to main must produce a green run for a commit
  whose diff is workflow+docs — verifying the invariant directly. End-to-end
  exit criterion: auto-release on the fix's merge commit completes
  gate → ship/prepare without the "no CI run appeared" failure.

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Diagnose the auto-release failure on the docs-only merge `24df9ebc` | Done | Zero CI runs exist for the SHA; `on.push.paths-ignore` (`**.md`, `docs/**`, …) suppressed the workflow, breaking the green-run invariant auto-release's fail-closed gate requires |
| 2 | Restore the invariant | Done | `paths-ignore` removed from the push trigger with a comment citing this failure; `changes` already scopes code jobs, so docs-only pushes conclude green |

## Notes

- Alternative rejected: teaching the auto-release gate to accept "no CI run
  because paths were ignored" — that weakens the fail-closed trust boundary
  (Plans 158/165) for a heuristic that can drift; making CI always produce a
  green run keeps the gate's contract exact.
