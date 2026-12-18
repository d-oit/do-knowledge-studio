# Plan 267 — CI: check the projected squash header before merge (#1393) (2026-12-18)

**Source**: issue #1393 — main run 50124843308 rejected the 137-character
squash header of #1392 (`fix(ai): provider response errors, tool limits,
export version, editor dirty check, selection card a11y (plan 264 wave 4
batch A) (#1392)`) after PR run 50124406129 had passed: the commitlint
workflow lints the commits that exist while the PR is open, but GitHub's
squash merge creates a *new* commit on main whose subject is the PR title
plus a space and the `(#N)` suffix — a header no PR-time check ever saw, and one that
cannot be repaired by retrying the merge.

## Evidence

- `commitlint.config.cjs` sets `header-max-length: [2, 'always', 120]`
  (everything else inherited from `@commitlint/config-conventional`; body and
  footer length rules disabled, `subject-case` disabled).
- `.github/workflows/commitlint.yml` runs `wagoid/commitlint-github-action`
  (commit-range linting) on push to main/develop and on pull_request — with
  `paths-ignore` for `docs/**`/`**.md`, so a docs-only PR got no linting at
  all, and nothing anywhere validated the PR title.
- The #1392 title alone was 129 chars; PR CI never looks at titles, so the
  128→137-char squash header only surfaced on main, after the merge.
- The branch-protection ruleset snapshot (`.github/Main Branch
  Protection.json`) requires only `CI + Labels Setup`; the new check gates
  merges through the repo's all-green merge procedure rather than the
  ruleset until the parent promotes it to required.

## Fix

- `scripts/check-squash-header.mjs` — projects the exact header GitHub's
  squash merge will create and lints it against the repository's
  `commitlint.config.cjs` using the same programmatic stack that backs
  wagoid/commitlint-github-action v6 (`@commitlint/load` +
  `@commitlint/lint`, added as devDependencies at 19.8.1 with the same
  `^19` ranges the action pins), so the PR-time check and the main-branch
  push lint agree by construction and can never drift apart.
  - Projection: `${title} (#${number})`, except that a title already ending
    with its own space-prefixed `(#N)` is used verbatim — GitHub does not
    append the number twice (docs.github.com, "Configuring commit merging
    for pull requests"). The 120 limit is read from the loaded config, never
    hard-coded.
  - Untrusted titles travel as data: `PR_TITLE`/`PR_NUMBER` environment
    variables → programmatic API. Nothing is interpolated into a shell.
  - Exit codes: 0 pass, 1 projected header violates the config, 2 usage or
    configuration error (missing/unparseable inputs, unloadable config) —
    fail closed, an unknown state must never read as a pass.
- `.github/workflows/pr-squash-header.yml` — new workflow, one job:
  - `pull_request` with `types: [opened, edited, reopened, synchronize]` —
    `edited` re-runs the check on a title edit alone (no push needed), and
    `synchronize` keeps the check present on every later head commit so it
    can be a merge gate.
  - Deliberately **no** `paths-ignore`: a docs-only PR still produces a
    squash commit on main, so its title must pass too (this also closes the
    docs-only blind spot the commit-range workflow has on PRs).
  - Title/number passed via `env:` from `github.event.pull_request.*`;
    the check step's `run` contains no `${{ }}` (template-injection safe).
  - Pinned action SHAs (same revisions the other workflows pin), top-level
    `permissions: contents: read`, concurrency group per PR, 15 min timeout.
- Commit-range linting is untouched: `commitlint.yml` keeps the wagoid step
  with `configFile: commitlint.config.cjs` and its push trigger; the 120
  limit and main history are unchanged.
- Tests:
  - `tests/check-squash-header.bats` (13 cases, process-level, runs in the
    quality gate's `bats tests/`): #1392 replay, 120/121 boundary including
    the suffix, shorten-without-push, `docs:` and `chore(release)` titles,
    non-conventional rejection, non-length rules (type-case), both dedupe
    branches, and the three fail-closed paths.
  - `src/lib/__tests__/workflows.test.ts` — new `Commit Lint Workflow` block
    pinning commit-range linting, and a `PR Squash Header Workflow` block
    pinning trigger types, absence of `paths-ignore`, env-based title
    passing (no `${{ }}` in `run`), permissions/concurrency, and the
    existence of the script + config the workflow references.

## Verification (LESSON-041 fail-first)

- `bats tests/check-squash-header.bats` → 13/13 green.
- Regression proof A (suffix-blind check — the defect that let #1392
  through): `projectSquashHeader` temporarily returned the bare title →
  tests 1, 2, 3, 5 and 10 failed (`bats tests/check-squash-header.bats`:
  `not ok 1 … not ok 3 rejects a projected header of 121 characters …`);
  restored → 13/13 green.
- Regression proof B1 (workflow drops `edited`): vitest
  `should run on every pull_request event that can change the title` →
  1 failed; restored → green.
- Regression proof B2 (title interpolated into the shell command instead of
  `env:`): vitest `should run the check script with the title passed as
  data` → 1 failed; restored → green.
- Regression proof C (fail-open on missing `PR_TITLE`): bats `fails closed
  when PR_TITLE is missing` → failed; restored (byte-identical) → 13/13.
- `bats tests/` (full suite) → 263/263 green.
- `npx vitest run src/lib/__tests__/workflows.test.ts` → 73/73 green.
- `pnpm test` (CI unit-tests command: root vitest + dks-core/dks-cli/dks-mcp
  suites) → exit 0; root suite alone: 322 files / 4154 tests passed
  (4 skipped by design), zero failures.
- `pnpm typecheck:test` → clean; `npx eslint` on the new script and the
  changed test file → clean; `pnpm install --frozen-lockfile` → lockfile up
  to date and passes the supply-chain policy check.
- `yamllint -d "{extends: default, rules: {line-length: {max: 120},
  indentation: {spaces: 2}}}" .github/workflows/pr-squash-header.yml` (the
  exact CI invocation) → clean; `actionlint` → clean;
  `./scripts/check-workflow-hygiene.sh` → 18 workflow(s) clean;
  `./scripts/validate-github-actions-shas.sh` → all references pinned.
- Replay equivalence with main's push lint: the #1392 replay lints the exact
  137-character subject recorded on main (`git log -1 --format=%s
  b5bbe068`), and a header that passes this check satisfies the same
  `header-max-length` rule the wagoid action enforces on main, so a later
  squash passes push lint by construction. Demonstrated with the same
  `@commitlint/load` + `@commitlint/lint` stack on full squash messages
  (header + body): a projected-passing title's squash commit →
  `pass-case valid: true` (long body line included, body rules disabled);
  the #1392 message as it landed on main → `1392-case valid: false |
  rules: header-max-length` — reproducing main run 50124843308.
- Known edge (documented assumption): for a title ending in `(#N)` *without*
  a leading space, GitHub's exact append/dedupe behaviour is unobservable
  from here; the check treats any `(#ownN)` suffix as final. Worst case the
  projection differs from GitHub by the suffix length on that pathological
  input only.

## Close criteria

- [x] The projected squash header (title plus the actual space-prefixed `(#N)` suffix) is checked
      against `commitlint.config.cjs` on open, edit, reopen and synchronize.
- [x] Untrusted titles are passed as data (env → programmatic API), never
      interpolated into a shell command.
- [x] Commit-range linting kept (pinned by the `Commit Lint Workflow` test).
- [x] #1392 replay fails (137 > 120); 120 passes and 121 fails including the
      suffix; shortening the title clears the check without a push.
- [x] `docs:` and `chore(release)` titles covered by tests.
- [x] The 120 limit and main history untouched; no release-bot changes.
- [x] Fail-first evidence recorded for every new regression test.
- [ ] Implementation PR opened from this branch by the parent (this record
      updated with the PR number).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Projected squash-header check: script + workflow + bats/vitest suites, fail-first verified | In review | `scripts/check-squash-header.mjs` + `.github/workflows/pr-squash-header.yml` added; 13/13 bats and 73/73 vitest green with all three defect injections demonstrated failing first; implementation PR to be opened by the parent from `docs/ci-squash-header-1393` |
