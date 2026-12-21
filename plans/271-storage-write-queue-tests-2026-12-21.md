# Plan 271 — Canonical write-queue coverage and session-routing split (#1395) (2026-12-21)

**Source**: issue #1395 — plan 264 findings 18 and 19. **Implementation PR**: #1418. #1385 fixed the
test-reset drain; `whenCanonicalWriteSettles` still needed direct coverage
while a write is in flight. #1412 had already split session routing into
`canonical-storage-write-routing.ts` (finding 19: write path 439 LOC, routing
117 LOC) and added partial queue tests. This plan adds the in-flight drain,
rejection, reset, lock and session-routing coverage without sleeps and records
the verification.

## Changes

- New `src/lib/studio/canonical-storage-write.test.ts` (327 lines, 5 tests).
  A deferred at-rest write-lock helper holds selected canonical writes by
  launch order; a `put` spy records the entity id of each landed record.
  1. Hold A, enqueue B, attach `whenCanonicalWriteSettles()`, enqueue C during
     the drain. Assert no write before release, order A → B → C, B settled
     while C is held and the waiter still pending, then waiter === C result
     and durable content is C.
  2. Rejection: a queued envelope that throws in `launchCanonicalWrite` at its
     turn (circular state → `JSON.stringify` TypeError) rejects its own
     promise, while the queue tail settles `{ ok: false, error: /circular/ }`
     and the next write still lands.
  3. Reset: `resetCanonicalStorageForTests()` waits on the held write and on
     B queued during the drain; the final raw record is null and status is
     `unavailable` (no straggler).
  4. Lock: the encryption flag and a locked session are installed while A is
     in flight; A is refused and queued B at its turn is refused as locked.
     The last good record stays untouched and nothing falls back to the
     legacy key.
  5. Session routing: `setLegacyPreferred(true)` while A is in flight sends
     queued B to the legacy key at B's turn; the canonical record stays A.
- No production code changed: the session-routing split and retry-at-turn
  target already landed in #1412.

## Verification (LESSON-041 fail-first)

- Red: replacing the `whenCanonicalWriteSettles` loop with a single
  `return await writeQueue` (the broken drain) failed 2 of 5 new tests:
  `holds A, queues B, enqueues C during the drain...` at
  `expect(waiterSettled).toBe(false)` (the waiter resolved early with B), and
  `drains an in-flight write and a write queued during reset...`
  (`expected { ok: false, verified: false, … } to deeply equal { ok: true,
  verified: true, … }`). Restored source → 5/5 green.
- `vitest run src/lib/studio` × 8 consecutive runs: all 8 green, 90 files /
  1155 tests each, durations 59.9–68.5 s. Residual failures: none (compare
  plan 264 wave 2's post-fix 10-run residual list).
- Targeted: `canonical-storage-write.test.ts` 5/5 + `canonical-storage.test.ts`
  16/16 green; `eslint` clean; `typecheck` and `typecheck:test` clean;
  `pnpm run build` clean; `lint`, `docs:check`, `check-file-size.mjs` clean.
- Full `pnpm run test`: 327 files passed, 1 skipped, 4,304 tests passed;
  the single failure (`tests/skill-description-budget.test.ts`, sandbox
  `python3` missing PyYAML) passed 2/2 on rerun after installing
  `PyYAML==6.0.3` for the local user (no repository change).

## Browser shadow and canary

- Production build (`pnpm run build`, Next 16.5.1) served on the chat preview
  port (3003) and driven in the Freebuff cloud Chromium. Local Playwright
  Chromium could not launch in this sandbox (missing `libglib-2.0.so.0`), so
  the real-browser checks ran in the cloud browser instead.
- Corpus: 250 entities, 125 claims, unicode titles, 156,131-byte import
  fixture. Import via the Export view JSON input → canonical export baseline
  fingerprint
  `4f1ab9beb68b80a9c4236a4595528ed2a26c417f117d07b007e5bde032c1aba5`
  (the raw fixture hashes `f411c59e…` because import adds the schema defaults
  `aliases: []`, `properties: {}`).
- Shadow pass: reload at `/` kept IndexedDB at 250 entities / 125 claims and
  the exported corpus matched the baseline with
  `node scripts/corpus-fingerprint.mjs --expect 4f1ab9be…` (exit 0).
- Canary: the same production build in the real browser completed import →
  root reload → export, matching the baseline fingerprint.
- Discrepancy found and filed separately: reloading at a view hash
  (`/#/export`) replaced the canonical IndexedDB record with the 8-entity seed
  state while hydration memory kept the imported 250 entities — see
  [Plan 272](272-view-hash-reload-overwrites-corpus-2026-12-21.md).

## Close criteria

- [x] Hold write A with a deferred promise, enqueue B, attach a waiter and enqueue C during the drain; assert order, no early resolution and latest durable content.
- [x] Test rejection, reset, lock and session changes without sleeps.
- [x] Prove a broken drain fails: the mutation fails 2/5 new tests; restored 5/5 green.
- [x] Repeat the studio suite eight times: 8/8 green, zero residual failures.
- [x] Session routing stays separate from queue mechanics and under the 500-line cap (`canonical-storage-write-routing.ts` 117 LOC, `canonical-storage-write.ts` 439 LOC).
- [x] Run browser shadow and canary checks (root-reload fingerprint match); report the hash-reload defect as Plan 272.
- [x] Record test results and update plan 264 (implementation PR #1418 recorded here and in the INDEX row).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | In-flight queue tests + fail-first proof | Done | 5 new tests; broken drain fails 2/5; restored 5/5 green |
| 2 | Determinism stress + browser shadow/canary | Done | 8/8 studio runs green (0 residual); root-reload fingerprint matched; hash-reload defect filed as Plan 272 |
