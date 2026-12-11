## LESSON-065: Dependabot never updates `pnpm-lock.yaml` for workspace subdirectory PRs — recreate cannot fix it

**Problem**: Three dependabot PRs bumping dependencies inside `packages/*`
(`vitest` in `/packages/dks-mcp`, `@types/node` in `/packages/dks-cli` and
`/packages/dks-mcp`) failed CI identically and repeatedly:

```text
Error: ERR_PNPM_OUTDATED_LOCKFILE
  ╰─▶ specifiers in the lockfile don't match specifiers in package.json:
      * vitest (lockfile: 5.1.1, manifest: 5.1.2)
```

`do-harness ci-explain` traced both failing jobs to the *Install dependencies*
step (`pnpm install --frozen-lockfile`), not to any test.

**Root Cause**: Dependabot updated each `packages/*/package.json` manifest but
does not regenerate the workspace root `pnpm-lock.yaml` for subdirectory PRs.
Waiting does not help and `@dependabot rebase` is refused once a PR branch has
non-dependabot commits ("edited by someone other than Dependabot"); even
`@dependabot recreate` rebuilds the branch from the same broken recipe, so the
lockfile stays stale forever.

**Solution**: Regenerate the lockfile deterministically on the PR branch:

```bash
git worktree add --detach /tmp/lockfix origin/<pr-branch>
cd /tmp/lockfix && pnpm install --lockfile-only
git diff --stat          # must be pnpm-lock.yaml only
git add pnpm-lock.yaml && git commit && git push origin HEAD:<pr-branch>
```

When main has moved too, take main's lockfile first
(`git checkout origin/main -- pnpm-lock.yaml`) and re-run
`pnpm install --lockfile-only` so the merge carries both sides' changes — a
bare conflict resolution loses one side's bump.

**Prevention**:
- Failure shape to recognise: `ERR_PNPM_OUTDATED_LOCKFILE` on *Install
  dependencies* in a dependabot PR is a missing lockfile update, not a broken
  dependency — never "rerun" it away.
- Match the pinned toolchain when regenerating: this repo pins
  `packageManager: pnpm@12.17.0`; a different local pnpm rewrites
  `lockfileVersion` and produces a noisy diff.
- `@dependabot recreate` reprints the PR from the recipe; it is not a lockfile
  repair tool. The only deterministic fix is regenerating the lockfile and
  pushing it.

**Files Modified**:
- three dependabot PR branches (`pnpm-lock.yaml` regeneration commits)
