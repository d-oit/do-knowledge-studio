# Releasing

Releases are cut from `main` by tagging a commit whose root `package.json`
`version` is that tag: the tag must equal the version, and the preflight
fails otherwise. In the ordinary case the tag is created *for* you —
`auto-release.yml` derives the next version from the conventional commits,
opens a release pull request, and tags it once that pull request is merged
(see "Cutting a release"). Nothing publishes unless the tagged commit passes
lint, typecheck, unit tests, and the production build (plus the `dks`
workspace builds, dogfooded through the read-only CLI).

There is no registry in this repository: every package is `private: true`
and Vercel deploys `main` on every merge. A "release" is therefore an
immutable GitHub Release carrying build provenance (`build-info.json`,
`checksums.txt`) plus a `release/verified/<tag>` completion receipt — a
trustworthy pointer to exactly which commit shipped which version.

## One-time setup

- **Enable release immutability** (repository **Settings → General →
  Releases → *Enable release immutability***). It is a repository toggle with
  no REST field, so it cannot be set from CI, and it applies to **future**
  releases only. With it on, publishing locks the release assets and the
  associated tag.
- **Agents never cut releases.** `scripts/agent-guard.sh` refuses
  `gh release create` in agent sessions, and `agents-docs/VERSION.md` states
  the same. Automation proposes (bump pull requests) and proves (preflight,
  build, receipt); the maintainer merges and the pipeline tags. A release
  created by hand still needs this explicit human instruction.

## Cutting a release

1. Land conventional commits on `main` (`fix:`, `feat:`, `perf:`; see
   `commitlint.yml`). Non-conventional subjects derive a patch; `docs:`,
   `chore:`, `test:`, `refactor:`, `style:`, `ci:`, and `build:` alone
   derive nothing.
2. After the `CI` workflow succeeds on `main`, `auto-release.yml`
   (`prepare`) derives the bump (`scripts/release-manager.sh next`: breaking
   → minor at 0.x, `feat` → minor, `fix`/`perf` → patch) and opens or
   refreshes `release/v<version>` once three release-worthy commits have
   accumulated (`eligible`; `--force` via manual dispatch overrides the
   count, never the green-`CI` gate).
3. A maintainer reviews and merges the proposal. The merge is the human
   authorization for the version number.
4. `auto-release.yml` (`ship`) sees the version on `main` with no tag,
   re-proves the previous release's completion receipt, and dispatches
   `release.yml` as a candidate.
5. `release.yml` resolves the mode, runs preflight (clean tree, tag ==
   `package.json` version, lint, typecheck, tests), builds (production
   build, `dks-cli`/`dks-mcp` builds, CLI smoke), creates the tag at the
   proven green `main` commit, asserts the tag peels to it, creates the
   immutable Release with exactly `{build-info.json, checksums.txt}`, and
   posts the `release/verified/<tag>` receipt.

## Recovery

- A **tag run** executes the workflow file from the tagged commit; a
  **dispatched recovery** executes the file from `main` and the payload from
  the tag. A `release.yml` fix therefore applies to an already-pushed tag
  without moving it: `gh workflow run release.yml -f tag=<tag>` runs the
  fixed file against the tagged commit, reusing an existing immutable
  Release. `gh run rerun` cannot do this — it replays the old file
  identically.
- A fix that lives in the *tagged tree* is different: the preflight verifies
  that exact commit, so a source fix merged only to `main` keeps failing
  every dispatched run. That is a deterministic payload failure: land the
  fix and release the next version instead of re-cutting. Re-cutting
  (delete, re-create on the fixed commit, push) stays the remedy only for a
  tag that has not published anything yet; once an immutable Release exists,
  a published version cannot be replaced, only followed by a new one.

## Pipeline lessons (v0.2.0 recovery)

- **`tag-candidate` always runs.** The job has no `if:` gate; the step
  early-returns unless the run is a release candidate. A conditional job
  skip transitively skips `tag-ready` → `publish` → `release-complete`, so
  a recovery run publishes nothing. Always-run with an in-step early
  return keeps the downstream chain intact.
- **Create the Release without `--target`, with `--verify-tag`.** The tag
  already peels to the proven commit (asserted before publish), so no
  `--target` is needed — and passing one fails dispatched recoveries on
  older SHAs with `403 Resource not accessible by integration`. `gh
  release create <tag> --verify-tag` matches upstream and avoids the
  `GITHUB_TOKEN` workflow-file guard.

## Verifying a download

With release immutability on, GitHub mints a release attestation
(`gh release verify <tag>`). Independently, `checksums.txt` covers
`build-info.json`, which binds tag → commit → version → run; the
`release/verified/<tag>` commit status on the tagged commit names the
`release.yml` run that proved it.

## Reference

- Bump policy and batch rule: `scripts/release-manager.sh --self-test`
  (hermetic controls; a check that cannot fail is decoration).
- Control plane (`resolve`, `require-main`, `receipt`, `existing-release`):
  `scripts/release_identity.py`.
- Derivation basis: root `package.json` is the single source of truth;
  `scripts/propagate-version.sh` syncs `VERSION` and the versioned docs.
  Workspace packages (`dks-core`, `dks-cli`, `dks-mcp`) stay
  version-independent while private.
