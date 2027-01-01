# Plan 296 — Two-generation PWA upgrade E2E, multi-tab coordination, privacy inventory (#1493)

**Status**: In progress — PR open
**Issue**: #1493 (follow-up to #1457 / Plan 288)
**Branch**: `test/pwa-two-generation-upgrade-1493`

## Problem

Plan 288's atomic-upgrade mechanism landed across three PRs (#1487 fail-closed
install, #1491 generation cache naming with a rollback window, #1492
user-controlled update timing). Its evidence was unit tests over `public/sw.js`
plus a source-text assertion. The gap is the one the repo keeps re-learning
(LESSON-041, LESSON-061): a test that reads the worker's source proves the
worker *mentions* the right thing, not that a browser behaves that way. Four
acceptance criteria from #1493 were open:

1. two-generation real-browser E2E (old client never loses its generation),
2. multi-tab coordination (no reload loops, no data loss),
3. a readiness privacy inventory audited against the precache manifest,
4. truthful, recoverable UI state when an install fails or a worker goes
   redundant.

## What was built

### A switchable deployment, not a fake worker

`e2e/helpers/generation-deploy.ts` starts a loopback HTTP server on an ephemeral
port that serves **two generations** of the real deployment:

| Served by the fixture | Why |
| --- | --- |
| `/sw.js` | The real `public/sw.js`, plus a `// deploy generation: <id>` comment so the bytes differ and the browser performs a real update check |
| `/precache-manifest.json` | The real manifest shape (`{ generation, urls }`), generated per generation |
| `/__deploy/generation-<id>.js` | The one generation-scoped chunk each generation precaches, with immutable cache headers |
| everything else | Proxied to the actual production build under test (`next start`) |

The worker, the install/activate lifecycle, `skipWaiting`, `clients.claim`, the
generation-scoped cache naming and the rollback window are all the shipped code.
Only the *deploy* is simulated: two generations that differ by one chunk instead
of a whole bundle. That is deliberate — it keeps the spec fast and deterministic
— and it is not a hand-written stand-in for the worker.

Because each test gets its own origin, its CacheStorage and IndexedDB start
empty, so no earlier spec can have prewarmed a chunk.

### Specs (`e2e/pwa-upgrade.spec.ts`, production build only)

| Case | What it proves |
| --- | --- |
| `keeps the running generation cached while the next waits, then keeps both` | A deployed generation installs and **waits**; the running page does not reload; the running generation's chunks are still cached (so a mid-session client never 404s); accepting the notice reloads exactly once and keeps **both** generations; a third generation prunes the oldest, so the window is bounded |
| `a second tab keeps running its generation instead of reload looping` | Every controlled tab is told about the waiting worker and advertises it; accepting in one tab reloads each tab **once** (two loads, not three); a note created in the second tab survives |
| `a failed install leaves the old worker in control and announces nothing` | With a precache URL that 404s, the installing worker reaches `redundant`, no update affordance appears, the page does not reload and the active generation's cache is byte-identical; repairing the deploy lets the same path succeed (recoverable) |
| `the precached shell holds no corpus text and no cross-origin entry` | Every cache entry is same-origin, no `/api` entry exists, and a note created through the UI never appears in a cached body |

### Static privacy inventory (`src/lib/studio/pwa-privacy-inventory.test.ts`)

Node-environment audit of the committed `public/precache-manifest.json` and
`public/sw.js`: same-origin root-relative paths only, no query or fragment, only
allowlisted asset extensions, no corpus/AI/provider path fragment, fixed shell
files plus `/_next/static/**` only, no remote `importScripts`, no
`eval`/`new Function`, manifest URL declared as a same-origin path. It fails when
someone widens the precache allowance, so widening becomes a reviewed decision.

## Evidence

- **Suite green**: `pnpm run build && pnpm run test:e2e:offline` → 11 passed
  (7 pre-existing offline-view cases + 4 new); unit audit 7 passed.
- **Mutation 1 — rollback window**: `ROLLBACK_GENERATIONS` 2 → 1. The
  two-generation spec fails on the accepted-upgrade assertion
  (`upgraded[dks-static-<A>]` is `undefined`): the previous generation was
  pruned. Restored.
- **Mutation 2 — fail-closed install**: removing the incomplete-precache `throw`
  alone did **not** fail the failed-install spec, because the read-back
  verification still aborted the install. Removing *both* the `throw` and the
  read-back `throw` makes it fail at `expect(installStates).toContain('redundant')`
  — i.e. the spec measures the guarantee, not one of its two implementations.
  Restored.
- **Mutation 3 — manifest widening**: appending
  `/_next/static/chunks/evil.js?token=leak` fails the query/fragment and
  extension audits. Restored.

## Findings

- **Every controlled tab reloads on activation, by design.** `updatefound` is a
  registration-level event, so each tab learns about the waiting worker, shows
  the notice, and sets its own `updatePendingRef`; `clients.claim()` then fires
  `controllerchange` in all of them. The first draft of the multi-tab spec
  assumed the *other* tab would keep running and failed (load count 2, not 1) —
  the assumption was wrong, the implementation is coherent, and the spec now
  asserts the real contract: one reload per tab, no loop.
- **Unsaved in-component text is still lost by that reload.** The reload is
  data-safe for canonical state (IndexedDB) but not for text typed into the
  quick-capture overlay, which is component state today. That is #1451's
  draft-first workflow, not a regression here; #1493's "draft loss" criterion is
  met only at the canonical-data level until #1451 lands.
- **Stale documentation fixed** (pre-existing): `docs/CACHE_INVENTORY.md` still
  documented `dks-static-v6` and "purged when the cache key version is
  incremented", which stopped being true in #1491. It now documents
  generation-scoped names, the rollback window, and a readiness privacy
  inventory table. ADR 063 was still `Proposed` for a shipped, now browser-proven
  decision; it is `Accepted`.

## Files

| File | Change |
| --- | --- |
| `e2e/helpers/generation-deploy.ts` | New: switchable two-generation deployment fixture |
| `e2e/pwa-upgrade.spec.ts` | New: four production-build upgrade/multi-tab/privacy cases |
| `src/lib/studio/pwa-privacy-inventory.test.ts` | New: static manifest + worker privacy audit |
| `playwright.config.ts` | `pwa-upgrade.spec.ts` added to `PRODUCTION_ONLY_SPECS` |
| `package.json` | `test:e2e:offline` runs the new spec |
| `.github/workflows/ci-and-labels.yml` | `offline` path filter includes the new spec + helper |
| `do-harness.toml` | `offline` sensor `when-changed` includes the new spec + helper |
| `docs/CACHE_INVENTORY.md` | Corrected cache names/lifecycle; readiness privacy inventory |
| `plans/ADRs/063-pwa-generation-cache-rollback.md` | `Proposed` → `Accepted`, with evidence |

## Acceptance criteria (#1493)

| Criterion | Status |
| --- | --- |
| Two-generation real-browser E2E (A→B, old client keeps its chunks, rollback window preserves the prior generation) | Done — real worker + real build, both generations asserted after the upgrade, bounded window asserted with a third generation |
| Multi-tab coordination (no reload loops, no draft loss) | Done for reload loops and canonical data; unsaved overlay text remains #1451 |
| Privacy inventory (no corpus/prompt precached or sent to a required service) | Done — static audit + real-browser cache-body audit; documented in `docs/CACHE_INVENTORY.md` |
| Redundant/failed worker UI is truthful and recoverable | Done — failed install reaches `redundant`, shows no affordance, reloads nothing, and succeeds once the deploy is repaired |

## Follow-ups

- **F1** — A tab whose update was accepted reloads even if the user is mid-typing
  in the quick-capture overlay; gate the reload on an explicit unsaved-work guard
  once #1451 introduces a persisted draft. Track with #1451.
- **F2** — `ROLLBACK_GENERATIONS` is counted in generations, not time, so two
  faster deploys can outrun a user's rollback budget (see ADR 063 consequences).
