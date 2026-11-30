# Plan 229 — zizmor cache-poisoning ignores: annual re-audit (2026-11-30)

**Source**: `zizmor.yml` accepted-risk ignores; Plan 228 (Wave 1, actions
supply-chain audit).
**Due**: re-audit annually (by 2027-11-30) or whenever cache usage changes.

## Context

Plan 228 added zizmor static analysis to CI. To keep the signal clean, several
`cache-poisoning` findings were recorded as accepted risk in `zizmor.yml`
rather than fixed by disabling the caches:

- Intentional pnpm store caches (`ci-and-labels.yml`, keyed by lockfile hash).
- Intentional build caches (Playwright browsers, Next.js build cache — keyed,
  restore-only; correctness never depends on them).

The recorded rationale: GitHub isolates caches by branch for fork PRs, so a
fork cannot overwrite the `main` cache entries; the remaining vector needs
same-repo write access, which is already a full trust boundary. Every `uses:`
ref is SHA-pinned and enforced by
`scripts/validate-github-actions-shas.sh`, so a poisoned cache cannot swap
executed code — worst case it restores stale build outputs keyed by lockfile
hash (a slowdown or a cache miss).

## Why this follow-up exists

Accepted-risk ignores rot: cache keys get copied to new jobs, new caches get
added without the same keying discipline, and the trust-boundary argument
drifts from what the file actually says. The header comment in `zizmor.yml`
already states "Re-audit annually or when cache usage changes" — this plan is
the dated, findable record of that promise.

## Falsifiable exit criteria

1. Re-run the `actions-audit` job (or `zizmor` locally) with the
   `cache-poisoning` ignores temporarily removed and confirm the only findings
   are the known intentional caches — no new unkeyed or overly broad
   `actions/cache` uses.
2. Verify each ignored line still refers to a cache keyed by lockfile hash
   (or OS + Next version for build caches) and that restore-only correctness
   still holds.
3. Either refresh the ignores (updating line numbers after workflow edits) or
   remove them if the workflows no longer cache that way. Update the
   `zizmor.yml` header date.

## Scope guard

Do not "fix" this by deleting all caches to silence the audit: that trades
minutes of CI time on every run for no trust-boundary gain (Plan 228). If a
new cache *does* cross a trust boundary (e.g. restores executable code across
branches), that is a real finding — fix the keying, not the audit.
