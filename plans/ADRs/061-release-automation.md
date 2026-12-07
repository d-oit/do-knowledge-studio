# ADR 061: do-harness-style release automation (adapted)

**Status**: Proposed
**Date**: 2026-12-07
**Plan**: 243
**Related**: `agents-docs/VERSION.md`, `scripts/propagate-version.sh`, `scripts/agent-guard.sh`, do-harness `release.yml` / `auto-release.yml` / `release-manager.sh` / `release_identity.py`

## Context

Releases today are fully manual (`agents-docs/VERSION.md`): the maintainer bumps
`package.json`, runs `propagate-version.sh`, pushes, waits for CI, then runs
`gh release create` by hand. There is no derivation policy (when is the next
version warranted?), no green-main gate binding a tag to a proven commit, and no
completion receipt telling automation whether a tag finished releasing. The
`d-o-hub/do-harness` pipeline solves exactly this with a resolve → preflight →
build → tag → publish → receipt chain plus an auto-release proposer. This repo
differs in three load-bearing ways: every package is `private: true` (no
registry), deploys happen on Vercel from `main`, and agents must never cut
releases autonomously (agent-guard blocks `gh release create`).

## Decision

1. **Adopt the do-harness control plane, re-targeted.** `scripts/release_identity.py`
   (`resolve`, `require-main`, `receipt`, `existing-release`) with fully-qualified,
   peeled refs; the green-main gate reads the `CI` workflow (`ci-and-labels.yml`)
   instead of `verify.yml`. Expected Release assets are `{build-info.json,
   checksums.txt}` — provenance, not registry tarballs.
2. **Adopt the derivation policy verbatim.** `scripts/release-manager.sh`
   (`status|next|eligible|prepare`, batch threshold 3, breaking→minor at 0.x,
   feat→minor, fix/perf→patch, non-conventional→patch) reading the version from
   root `package.json`. `prepare` bumps only the root manifest and re-runs
   `propagate-version.sh`; workspace packages (`dks-core`, `dks-cli`, `dks-mcp`)
   stay version-independent while private.
3. **Two workflows, same separation.** `release.yml` owns the only `gh release
   create` in CI (tag push, candidate dispatch, recovery dispatch, dry-run);
   `auto-release.yml` only proposes bump PRs and dispatches candidates after the
   green-`CI` gate. The agent guard stays unchanged: automation proposes, the
   maintainer merges and the pipeline tags.
4. **Omit what has no counterpart.** No `semver.yml` (no published API baseline;
   typecheck + tests are the contract), no registry/OIDC setup, no man/completion
   artifacts.
5. **Require release immutability** (Settings → General → Releases) as one-time
   setup, like do-harness; the `existing-release` check refuses mutable, draft,
   or differently-asseted Releases.

## Consequences

- Tags become trustworthy pointers: a tag exists only on the exact green `main`
  commit whose `package.json` version it names, with a `release/verified/<tag>`
  receipt to prove the pipeline finished.
- Auto-release PRs make the next version visible early; the maintainer merge
  remains the human authorization for every version number.
- Vercel behavior is unchanged (deploys `main`); GitHub Releases become markers
  with verifiable build provenance.
- Forward fix for the open low-severity minimatch alert rides the normal
  dependency flow, not this pipeline.
