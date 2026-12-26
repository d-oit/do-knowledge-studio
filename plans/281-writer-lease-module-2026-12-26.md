# Plan 281 — Encrypted-workspace writer lease module (#1453, PR 1)

Status: **Done**

## Problem

When at-rest encryption is enabled, cross-tab plaintext sync is disabled
(`cross-tab.ts` rejects incoming messages and suppresses outgoing broadcasts
when `isAtRestEncryptionEnabled()`). Two unlocked tabs therefore cannot see
each other's changes — the last writer's whole-corpus encrypted envelope
silently overwrites the other tab's edits and deletions, with no conflict
surfaced to either user.

## Fix (PR 1: lease module only)

New module `src/lib/studio/writer-lease.ts` providing a Web Locks-based
writer lease. Only the tab holding the lease may write; secondary tabs get
`{ held: false }` and must go read-only (UI integration in a later PR).

- `acquireWriterLease(deps?)` — attempts an exclusive `navigator.locks`
  request with `ifAvailable: true`. Returns `{ held: true, release() }` or
  `{ held: false }` immediately when another tab holds the lock.
- `holdsWriterLease()` — synchronous state check for the write path.
- `releaseWriterLease()` — idempotent release; advances the generation
  counter to invalidate pending acquisitions.
- Generation counter prevents stale concurrent acquisitions from claiming
  the lease.
- Degraded mode: when Web Locks are unavailable, the lease is granted
  unconditionally with a loud warning — callers must surface this in the UI
  (#1453 stage 3: never silently fall back to independent writers).
- Injectable `locks`, `onAcquired`, `onLost` deps for testing.

## Tests (fail-first, LESSON-041)

10 tests covering: acquire when available; denied when another tab holds;
acquire after external release; already-held returns existing lease;
degraded mode without Locks; onAcquired called/not-called; idempotent
release; denied-handle release is a no-op; injected locks API used.

**Re-injected the defect** (removed the `lock === null` check — simulating
silent fallback to independent writers): 4 tests failed. Restored the fix;
all 10 pass.

## Verification

- Full suite: 4499 passed, 0 failed (352 files)
- Lint: zero warnings | Typecheck: pass
- Module: 173 lines | Tests: 185 lines

## Files

| File | Change |
|------|--------|
| `src/lib/studio/writer-lease.ts` | New module: lease acquire/release/state |
| `src/lib/studio/writer-lease.test.ts` | 10 tests with mock LockManager |

## Later PRs (#1453)

- PR 2: integrate lease with at-rest session lifecycle (acquire on unlock,
  release on lock/disable/teardown)
- PR 3: gate the canonical write path on `holdsWriterLease()`; read-only
  state for secondary tabs
- PR 4: UI banner distinguishing read-only from unlocked; degraded-mode
  warning
- PR 5: real-browser two-tab tests with a real corpus
