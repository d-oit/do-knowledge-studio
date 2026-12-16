## LESSON-070: GitHub updates PR branches on its own — re-fetch immediately before every force-with-lease push

**Problem**: Pushing a rebased PR branch with
`git push --force-with-lease origin <local>:<pr-branch>` was rejected with
`stale info` even though no human or session had pushed since the last fetch.
The remote branch had advanced by a commit GitHub itself created:
`c45216be Merge branch 'main' into <pr-branch>` — an automatic branch update
performed as part of the auto-merge machinery while the PR's checks ran.

**Root Cause**: With several PRs merging concurrently (a merge sweep plus
Dependabot), the PR's remote ref can move between your fetch and your push:
GitHub auto-merges `main` into the PR branch, and merge sweeps update bases.
A lease pinned to an earlier fetch is stale by construction, and the failure
message does not say who moved the ref.

**Solution**: Never reuse a previous fetch for the lease. In one command,
fetch the exact PR branch, read its fresh OID, and push against it:

```bash
git fetch origin <pr-branch> -q
git push --force-with-lease=<pr-branch>:$(git rev-parse origin/<pr-branch>) \
  origin <local>:<pr-branch>
```

If it is rejected again, fetch and inspect what moved before forcing — a merge
commit titled "Merge branch 'main' into …" means GitHub did it and your rebase
is still the right replacement.

**Prevention (same session, local tooling)**: the commit-msg hook enforces
conventional commits on every commit, so `git commit --fixup` fails
(`fixup! …` is not a conventional type). Write a real `fix(...)`/`chore(...)`
message and squash later, or use `edit` stops in an interactive rebase.

**Prevention (same session, local tooling)**: the pre-commit quality gate
(lint + typecheck×3 + markdown + skill surfaces) runs even in FAST mode and
can exceed a 120 s shell timeout, killing the commit mid-hook. Budget ≥300 s
for commits on this repo.
