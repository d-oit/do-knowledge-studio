# ADR 063: PWA app-shell generation-based cache naming with a rollback window

**Status**: Accepted
**Date**: 2026-12-28
**Accepted**: 2027-01-01 — real-browser evidence in Plan 296 (`e2e/pwa-upgrade.spec.ts`)
**Plan**: 288 (PR 2, increment 1)
**Related**: `public/sw.js`, `scripts/generate-precache-manifest.mjs`, `src/lib/studio/pwa-cache.ts`, `e2e/pwa-cache-policy.spec.ts`

## Context

PR 1 of Plan 288 (#1457) made the service-worker install fail-closed: every
precache URL must cache and read back before `skipWaiting()`, so a partial
shell never activates. But the static cache is still a single fixed name
(`dks-static-v6`), and the `activate` handler deletes every cache outside a
fixed allowlist immediately. Two consequences remain:

1. **No rollback.** When build B activates, build A's cache is deleted at once.
   A client still running build A's already-loaded HTML references A's hashed
   chunks; once A's cache is gone those lazy-loaded chunks 404 and the old
   client breaks mid-session (issue acceptance criterion: an old client during
   an A→B deployment must never lose its assets).
2. **No generation identity.** The cache name does not identify which build
   produced it, so "which release does this cache belong to" is not inspectable.

The precache manifest (`public/precache-manifest.json`) is regenerated every
build from the completed build output, so it is the natural place to stamp a
generation identity that the worker reads at install time.

## Decision

1. **The manifest carries a generation.** `scripts/generate-precache-manifest.mjs`
   now writes `{ urls, generation }`, where `generation` is the build epoch
   milliseconds as a string (`String(Date.now())`). Epoch ms is chosen because
   it is both build-identifying and *orderable*, which the rollback window
   needs; a content hash alone would identify a build but could not be ordered.
   A content hash may be added later for stronger identity (non-goal here).
2. **Caches are named per generation.** The worker names the precache cache
   `dks-static-<generation>`. Install caches into that generation's cache
   (preserving PR 1's fail-closed + read-back + skipWaiting-only-on-success).
3. **Activate keeps a rollback window.** On activate the worker keeps the
   `ROLLBACK_GENERATIONS` (2) newest numeric `dks-static-<generation>` caches
   (current + one previous) plus `MODEL_CACHE` and any non-numeric
   `dks-static-*` cache (the fallback), and deletes older `dks-*` caches. Because
   `caches.match()` reads across all caches, a client on the previous generation
   still resolves its chunks during the window.
4. **The fetch write path targets the current generation.** `cacheFirst` and
   `navigationFallback` write through `getStaticCacheName()`, which returns a
   module-cached name and re-derives it from the manifest after a worker
   restart (a worker cannot rely on install having run in the same instance).
   Reads are unchanged (`caches.match` searches all caches).
5. **Only `dks-`-prefixed caches are managed.** Activate no longer deletes
   caches outside the app's own `dks-` prefix; deleting foreign caches on a
   shared origin was over-broad. This is a deliberate tightening.

## Consequences

- A client mid-session on build A keeps working after build B activates, because
  A's generation cache is retained for the rollback window.
- Cache names are inspectable per release (`dks-static-<epochMs>`).
- **Delivered in later PR 2 increments:** user-controlled update timing (install
  no longer calls `skipWaiting()`; `service-worker-registration.tsx` shows an
  "Update available" notice and posts `SKIP_WAITING` only when the user accepts).
- **Validated in a real browser (Plan 296, `e2e/pwa-upgrade.spec.ts`):** a
  two-generation deploy keeps the running generation cached while the next
  waits, both generations survive an accepted upgrade, a third generation prunes
  the oldest (the window is bounded, verified by shrinking
  `ROLLBACK_GENERATIONS` to 1 and watching the spec fail), a failed install
  leaves the previous worker in control with no update affordance, and every
  controlled tab reloads exactly once on activation.
- **One previous generation is the whole rollback budget.** The window is
  counted in generations, not time: a deploy that is superseded twice before a
  user reloads can no longer be rolled back to the generation they are actually
  running. Raising `ROLLBACK_GENERATIONS` trades storage for that.
- **Storage bound:** the window bounds the shell to two generations; the fetch
  write path re-derives its cache name from the manifest after a worker restart,
  which the two-generation spec exercises across a real reload.
