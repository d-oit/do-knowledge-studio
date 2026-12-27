# Plan 288 — PWA App-Shell Atomic Upgrades (#1457)

Status: **In progress** — PR 1 (fail-closed install + verification)

## Problem

`public/sw.js` install handler catches `cache.add()` failures per-URL, logs
them as warnings, and calls `skipWaiting()` unconditionally. A partially
cached release activates, then the activate handler deletes every prior
static cache. The user loses the last working offline shell.

## Fix (PR 1)

**Fail-closed install with read-back verification**:

1. **Track failures**: Collect every `cache.add()` rejection instead of
   swallowing them. If any required URL fails, throw — the install fails and
   the old worker stays active with its old cache.
2. **Read-back verification**: After caching, read each URL back from the
   cache. If any URL is missing or unreadable, throw.
3. **Only skipWaiting on success**: `skipWaiting()` is called only after all
   URLs are cached AND verified. A failed install never activates.
4. **Activate cleanup is safe**: Since install now fails atomically, the
   activate handler's cache deletion only runs when the new cache is fully
   verified. The old cache is deleted only when its replacement is proven
   complete.

## What this does NOT do (PR 2 follow-up)

- User-controlled update timing (remove `skipWaiting()`, add "Update available" UI)
- Generation-based cache naming with rollback window
- Multi-tab coordination during updates
- Real-browser upgrade tests with two build generations

## Files

| File | Change |
|------|--------|
| `public/sw.js` | Fail-closed install + read-back verification |
| `e2e/pwa-cache-policy.spec.ts` | Add install failure + verification tests |
