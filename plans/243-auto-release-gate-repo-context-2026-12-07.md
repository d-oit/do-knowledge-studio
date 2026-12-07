# Plan 243 — Auto-release gate needs an explicit repository

- **Date:** 2026-12-07
- **Status:** Implemented
- **Trigger:** `auto-release` failed on every push to `main` after ADR 061 landed, including the merge commit for Plan 242 Wave 2.

## Cause

The `gate` job in `.github/workflows/auto-release.yml` never checks out the repository. Its first step names the repository explicitly (`gh api "repos/$GITHUB_REPOSITORY/..."`) and succeeded, but the next step called `gh run list`, `gh run watch`, and `gh run view` with no `--repo`, so `gh` tried to infer a base repository from a working tree that does not exist:

```text
failed to determine base repo: failed to run git: fatal: not a git repository
```

The job exited before it could evaluate CI, so the release chain reported failure on a red-free commit.

## Fix

Pass `-R "$GITHUB_REPOSITORY"` to every `gh run` call in that step, through one `repo` array so a future command cannot miss it. No checkout was added: the gate only reads run state, and adding a checkout would give a release job a working tree it does not need.

## Verification

- `gh run list -R <repo> --workflow ci-and-labels.yml --commit <sha>` and `gh run view -R <repo> <id> --json conclusion` were run locally against this repository and return the expected run data, which is the failure mode the job hit.
- YAML lint and the repository's workflow consistency checks pass; the workflow is otherwise unchanged.
- The real check is the next `auto-release` run on `main`, which should reach "CI run … is green" or fail for a real CI conclusion rather than a missing repository.

## Second cause: the run does not exist yet

The next `auto-release` run on `main` (commit `53a719a`) failed one step later, with
`no CI run exists for 53a719a…; nothing is proven`, even though the CI run for that
commit was already queued. `auto-release` starts in the same instant as CI, and
GitHub had not yet created the CI run when the gate asked.

The gate now polls for the run for up to five minutes before failing, then checks
its status and waits if it is still running. Two shell details matter:

- the loop uses `if [ -n "$run_id" ]; then break; fi`, not `[ … ] && break`: a false
  test as the final command of an AND-list returns 1, which `set -e` treats as fatal.
- `run_id` is read as `${run_id:-}` after the loop, because `set -u` would otherwise
  reject an unset variable when no run ever appears.
