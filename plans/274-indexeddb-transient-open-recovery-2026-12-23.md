# Plan 274 — IndexedDB transient open failure recovery (#1454)

Status: **Done**

## Problem

`openCanonicalDatabase()` in `src/lib/studio/canonical-storage-idb.ts` caches a
single module-level `dbPromise`. When `request.onerror` or `request.onblocked`
fires, the promise rejects but `dbPromise` still holds the rejected promise.
Only `onversionchange` clears it. Once a tab blocks an upgrade or the browser
encounters a transient opening error, every subsequent read/write reuses that
rejection — even after the blocking tab closes or the transient condition
clears. The user is stuck until a full page reload.

## Root cause (canonical-storage-idb.ts, lines 37–70)

```typescript
let dbPromise: Promise<IDBDatabase> | null = null

export const openCanonicalDatabase = (): Promise<IDBDatabase> => {
  if (dbPromise !== null) return dbPromise  // ← returns rejected promise forever
  // ...
  request.onerror = () => reject(...)        // ← rejects but doesn't clear dbPromise
  request.onblocked = () => reject(...)      // ← same
  dbPromise = promise
  return promise
}
```

## Fix design

### 1. Attempt generation tracking

Replace the single `dbPromise` with a generation-tracked attempt:

```typescript
interface DbAttempt {
  generation: number
  promise: Promise<IDBDatabase>
  settled: boolean
}

let currentAttempt: DbAttempt | null = null
let generationCounter = 0
```

- Each `openCanonicalDatabase()` call that starts a new open increments
  `generationCounter` and creates a new `DbAttempt`.
- On `onerror`/`onblocked`: only clear `currentAttempt` if the rejecting
  attempt's generation matches the current one. A late rejection from a
  superseded attempt must not clear a newer healthy attempt.
- On `onsuccess`: only resolve if the attempt is still current. Close the
  database handle if it has been superseded.
- On `onversionchange`: close the db and clear only if generations match.

### 2. Single-flight while pending

While an attempt is pending (not yet settled), concurrent callers share the
same promise. Once settled (resolved or rejected), the next call starts a fresh
attempt.

### 3. Retry entry point

Expose `retryCanonicalStorageOpen()` that clears any cached rejected attempt
and triggers a fresh open. Wire this into the hydration-refusal/empty-state
workflow so users get a **Retry canonical storage** button instead of being
told to reload the page.

### 4. Safety guarantees

- A late `onsuccess` from a superseded attempt closes its db handle without
  resolving the current attempt's promise.
- A late `onerror` from a superseded attempt does not clear the current attempt.
- `onversionchange` only clears the matching generation.
- The existing `closeCanonicalDatabase()` test helper still works.
- No auto-retry loop: the user explicitly triggers retry.

## Acceptance criteria (from issue #1454)

- [ ] Injected open blocked/error → next open succeeds; the initial rejection
      is observable, the rejected promise is not reused, and a verified
      canonical envelope is rehydrated.
- [ ] Subsequent saves go to canonical IndexedDB and the displayed storage
      status matches the actual verified routing.
- [ ] An established/metadata-present workspace never falls back to legacy
      localStorage merely because a transient open failed.
- [ ] Superseded attempt callbacks, blocked upgrades, simultaneous tabs,
      timeouts, and unavailable IndexedDB do not cause unbounded retry, stale
      callback removal, duplicate initialization, or plaintext unlock bypass.
- [ ] Unit tests cover failed-open then succeed for plaintext and encrypted
      (locked/unlocked) stores and prove fail-first by retaining the rejected
      promise.
- [ ] A corrupt canonical record remains refused.

## Files to change

| File | Change |
|------|--------|
| `src/lib/studio/canonical-storage-idb.ts` | Generation-tracked attempt, clear-on-reject, stale-handle close |
| `src/lib/studio/canonical-storage-idb.test.ts` | New tests for retry-after-failure, superseded attempts |
| `src/lib/studio/canonical-storage.ts` | Expose retry entry point, distinguish transient from permanent failure |
| `src/components/studio/views/storage-status-banner.tsx` | Add retry-open button for transient open failures |
| `src/lib/i18n/messages/storage-status.ts` | New copy for retry-open action |

## Verification plan

1. **Fail-first**: Write test that injects `onerror` then verifies the next
   `openCanonicalDatabase()` call succeeds. Run against unfixed code — must fail.
2. **Implement fix**: Generation-tracked attempts.
3. **Re-inject defect**: Restore old `dbPromise` behavior, watch test fail.
4. **Restore fix**: Test passes.
5. **Full suite**: `pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build`
6. **Studio suite**: `pnpm exec vitest run src/lib/studio` — all green.

---

## Results (2026-12-23)

### Files changed

| File | Change |
|------|--------|
| `src/lib/studio/canonical-storage-idb.ts` | Generation-tracked `DbAttempt` replaces single `dbPromise`. Rejected attempts clear the cached slot immediately. Superseded `onsuccess` rejects its promise (does not leave it pending) and closes the stale handle. |
| `src/lib/studio/canonical-storage-idb-recovery.test.ts` | NEW — 12 tests covering retry-after-error, retry-after-blocked, superseded attempt handling, single-flight, versionchange, IndexedDB-unavailable recovery |
| `src/lib/studio/canonical-storage-retry.ts` | NEW — `retryCanonicalStorageOpen()` orchestration: re-reads + decodes the envelope, rehydrates, verifies entity count, then clears the hydration refusal |
| `src/lib/studio/canonical-storage-retry.test.ts` | NEW — 6 tests for the retry orchestration |
| `src/components/studio/views/quarantine-banner.tsx` | Added `RetryStorageButton` shown when `raw === null` (transient open failure, nothing could be read) |
| `src/components/studio/views/quarantine-banner.test.tsx` | Updated lucide mock for `RefreshCw`, mocked retry module, updated unreadable-bytes test to expect retry button |
| `src/lib/i18n/messages/announce.ts` | New copy: retry button label, busy state, success/failure toasts |

### Bug found during implementation

The first version of the fix left the promise **pending forever** when a
superseded attempt's `onsuccess` fired late (the handler closed the db and
returned without settling the promise). This caused `closeCanonicalDatabase()`
in test cleanup to hang, which cascaded into hook timeouts and hydration-gate
stuck states across the full suite (8+ spurious failures). Fixed by rejecting
the superseded promise with a clear error instead of leaving it pending.

### Fail-first verification (LESSON-041)

- Unfixed code: **4 of 12** recovery tests fail (rejected promise reused)
- Fixed code: **12 of 12** pass
- Re-injected defect via `git stash`: 4 fail again; restored: 12 pass

### Full quality gate

- `pnpm run lint`: zero warnings
- `pnpm run typecheck`: pass
- `pnpm run typecheck:test`: pass
- `pnpm run test`: **4396 passed, 0 failed** (347 files)
- `pnpm run build`: pass

### Pre-existing failures noted

The 4 `recovery-restore-verification.test.ts` failures observed during
development were confirmed pre-existing (present on clean `b019978a` without
any changes). After the hanging-promise fix, the full suite is fully green.
