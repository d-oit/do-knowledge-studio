# Plan 243 — do-harness-style release automation, adapted

- **Date:** 2026-12-07
- **Status:** In progress
- **Goal:** Adopt the `d-o-hub/do-harness` release trust chain (resolve → preflight → build → tag-candidate → tag-ready → publish → release-complete, plus auto-release prepare/ship) in a form that fits this repository: a private Next.js app deployed via Vercel, no registry, maintainer-cut releases only.
- **Request:** "create the same release logic like d-o-hub/do-harness adapt for this codebase"

## What do-harness does (source of truth)

- `release.yml`: `resolve` (mode + exact commit from workflow source, never payload), `preflight` (clean tree, tag == workspace version, strict evidence), `build` (five native targets, dogfooded), `tag-candidate` (tags only the current green main commit), `tag-ready` (read-only peel check), `publish` (crates.io → registry-validation → GitHub Release → npm from Release assets), `release-complete` (posts `release/verified/<tag>` status receipt).
- `auto-release.yml`: `prepare` opens/refreshes a version-bump PR once the batch threshold is met on green main; `ship` dispatches `release.yml` as a candidate once the bump is on main with no tag.
- `scripts/release-manager.sh`: hermetic derivation — conventional-commit classification, bump policy (breaking → major≥1.0/minor@0.x, feat → minor, fix/perf → patch, non-conventional → patch, internal/rename rules), batch threshold 3, `prepare` rewrites every managed manifest.
- `scripts/release_identity.py`: fail-closed control plane — `resolve`, `require-main`, `receipt`, `existing-release`; fully-qualified refs, peeled tags, immutable-release + exact-asset-set checks.
- Guardrails respected here: `gh release create` never autonomous; release immutability; OIDC-only publishing.

## Deliberate adaptations (this repo is not do-harness)

| do-harness | This repo | Reason |
|---|---|---|
| Tag == `Cargo.toml` workspace version | Tag == root `package.json` version | `package.json` is the single source of truth (`agents-docs/VERSION.md`); `propagate-version.sh` syncs `VERSION`/docs |
| crates.io + npm publish via OIDC | No registry publish; immutable GitHub Release with `build-info.json` + `checksums.txt` | All packages are `private: true`; deploys via Vercel on `main` |
| 5 native targets + dogfood binary | `pnpm run build` + `dks-cli`/`dks-mcp` builds + CLI smoke (`dks doctor`-class read path) | No native targets exist |
| `verify.yml` push run gates candidate | `CI` workflow (`ci-and-labels.yml`) success on the exact SHA gates candidate | `CI` is this repo's main signal |
| Batch threshold 3, same bump policy | Same (`3`; `breaking`→`minor` at `0.x`, `feat`→`minor`, `fix`/`perf`→`patch`) | Current version `0.2.0`; consistent with conventional-commit setup (`commitlint.yml`) |
| `semver.yml` via cargo-semver-checks | Omitted; recorded as non-goal | No published API baseline exists (private packages); typecheck + tests are the contract |
| man pages, completions, SDK packs | Omitted | No such artifacts exist |

## Work items

1. **Plan + ADR** (this file, `plans/ADRs/061-release-automation.md`).
2. **`scripts/release-manager.sh`** — hermetic `status|next|eligible|prepare`; version from root `package.json`; `prepare` bumps root version + runs `propagate-version.sh`; workspace packages stay independent (private, internal).
3. **`scripts/release_identity.py`** — `resolve|require-main|receipt|existing-release`; expected assets `{build-info.json, checksums.txt}`; green-main gate reads `CI` workflow runs.
4. **`.github/workflows/release.yml`** — resolve → preflight → build → tag-candidate → tag-ready → publish (GitHub Release only) → release-complete receipt. No `gh release create` outside this workflow; maintainer dispatch or `v*` push only.
5. **`.github/workflows/auto-release.yml`** — `prepare` (bump PR after green `CI` + threshold) → `ship` (candidate dispatch). PR merged by maintainer (main requires PRs; GITHUB_TOKEN proposals need approval).
6. **`docs/releasing.md`** — cutting a release, recovery, verification, one-time setup (release immutability toggle).
7. **Docs touch-ups** — link `agents-docs/VERSION.md` to `docs/releasing.md`; keep the `gh release create` guard (agent-guard + VERSION.md) unchanged.

## Falsifiable exit criteria

- `bash scripts/release-manager.sh --self-test` passes (hermetic bump/eligibility matrix).
- `python3 scripts/release_identity.py --help` lists the four entry points; `resolve` dry-run on a synth checkout returns `mode=dry-run`.
- Dispatching `release.yml` with neither input runs green and publishes nothing (dry-run); preflight fails closed on tag/version mismatch (tested with a scratch tag, never pushed).
- `pnpm run workflows:check`, yamllint, action-pin check, and the quality gate pass.
- No registry secret is introduced; `gh release create` appears only in `release.yml` plus the existing guard/docs references.
