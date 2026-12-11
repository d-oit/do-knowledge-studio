## LESSON-067: `UNSTABLE` merge state with all-green checks is GitHub staleness — close/reopen forces the recompute

**Problem**: The release PR reported `mergeStateStatus: UNSTABLE` while every
required check passed (`do-harness pr checks` verdict PASS, `gh pr checks`
showed nothing red) and the PR's files did not conflict. The merge sweep kept
answering `merge_state_dirty`, and both `do-harness pr update-base` and a
wait-and-retry changed nothing.

**Root Cause**: Two compounding quirks:

1. GitHub recomputes `mergeStateStatus` asynchronously on PR *events*; a long
   quiet PR can sit on a stale verdict indefinitely. The repo's
   `pr-merge-state-diagnoser.yml` only triggers on
   `pull_request: [opened, reopened, synchronize, ready_for_review]` — no
   schedule, no dispatch — so it cannot fire on a quiet PR either.
2. `UNSTABLE` specifically means a *non-required* check is red or pending. On
   the quiet PR it was CI mid-rerun after a close/reopen; distinguish it from
   `BLOCKED` (required checks) before hunting for failures.

**Solution**: Close and immediately reopen the PR. That fires the `reopened`
event, kicks the diagnoser, and makes GitHub recompute; it also re-runs CI, so
wait for the fresh check runs to complete (verify via
`commits/<head>/check-runs` filtered on `status != "completed"`) before
re-running the sweep. After the recompute the state flipped to `CLEAN` and the
sweep merged immediately.

**Prevention**:
- `gh pr checks` with zero red rows + `UNSTABLE` = staleness or a pending
  non-required run, never a reason to rerun the whole pipeline or touch
  branch protection.
- Close/reopen is event-safe: it cancels nothing, re-runs CI on the same head,
  and is fully reversible. An empty-commit nudge dirties the branch instead.

**Prevention (related, same session)**: `wagoid/commitlint-github-action`
lints *merge commits* too — a merge bringing the base in must use a
conventional type (`chore(deps): merge main …`), not `merge: …`, or the
commitlint check fails the PR after the conflict work is already done.
