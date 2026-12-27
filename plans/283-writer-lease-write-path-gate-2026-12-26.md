# Plan 283 — Gate canonical writes on writer lease status (#1453, PR 3)

Status: **Done** — implementation complete, pending PR

## Problem

The writer lease (Plans 281–282) is acquired and released correctly, but
nothing enforces it. A secondary tab whose lease acquisition was denied
(`getWriterLeaseStatus() === 'denied'`) can still write to the canonical
envelope — silently overwriting the lease holder's changes. This is the
exact data-loss scenario #1453 exists to prevent.

## Delivery lifecycle (per AGENTS.md: persistence changes need shadow + canary)

| Stage | Exit criterion |
|-------|---------------|
| Production | Two unlocked tabs, encryption on: tab B edits after tab A holds the lease — tab B's write is silently lost today |
| Reproduce | Unit test: mock lease status 'denied', attempt a canonical write, observe it succeeds (the defect) |
| Candidate fix | Extract write guards to a new module; add lease gate; write refused when 'denied' or 'acquiring' |
| Evaluate | Fail-first: re-inject the defect (remove lease gate), watch the new test fail; restore, watch it pass |
| Adversarial | Probe: lease status changes mid-write; degraded mode allows writes; 'not-required' when encryption off allows writes; guard extraction preserves all existing guard behavior |
| Shadow | All existing canonical-storage tests pass unchanged (guard extraction is behavior-preserving); full suite green |
| Canary | Real-browser: two tabs, encryption on, tab A unlocks (holds lease), tab B unlocks (denied) — tab B's edits do not persist; tab A's edits persist; tab A closes → tab B acquires lease on next session event → tab B can write |
| Promote | Merge after CI + review + real-browser evidence recorded |
| Rollback | Revert PR; lease module (Plans 281–282) remains but unenforced — same as pre-PR-3 state, no data loss introduced |

## Design

### 1. Extract write guards to `canonical-storage-write-guards.ts` (new module)

`canonical-storage-write.ts` is at 446/450 lines. Extract all eligibility
guards from `launchCanonicalWrite` into a new module:

- `isSyncBlocked()` check (hydration refusal)
- `getHydrationWriteRefusal()` check (Plan 272 seed-state protection)
- `encrypted && !hasAtRestSessionKey()` check (locked workspace)
- `encrypted && isAtRestUnlockInFlight()` check (unlock window)
- **NEW**: `encrypted && leaseStatus === 'denied'` check (secondary tab)
- **NEW**: `encrypted && leaseStatus === 'acquiring'` check (lease pending)

The guards module exports a single function:

```typescript
export const checkWriteEligibility(): CanonicalWriteResult | null
// Returns null when the write is allowed, or a refused CanonicalWriteResult
// with the appropriate error message and status side-effects already applied.
```

All guard side-effects (status updates, warning latches) stay in the guards
module. `launchCanonicalWrite` calls `checkWriteEligibility()` first; if it
returns a result, that result is returned immediately.

This is a **behavior-preserving extraction** — every existing guard moves
verbatim. The only new logic is the two lease checks.

### 2. Lease gate logic

```typescript
// In canonical-storage-write-guards.ts:
if (encrypted) {
  const leaseStatus = getWriterLeaseStatus()
  if (leaseStatus === 'denied') {
    // Another tab holds the lease — this tab is read-only.
    if (!wasLeaseDeniedWarned()) {
      log.warn('Studio is not saving: another tab holds the writer lease. ' +
        'This tab is read-only until the lease is released (#1453).')
      markLeaseDeniedWarned()
    }
    setStatus('locked', 'another tab holds the encrypted-workspace writer lease')
    return { ok: false, verified: false, error: 'another tab holds the writer lease' }
  }
  if (leaseStatus === 'acquiring') {
    // Lease acquisition in flight — refuse conservatively. The write will be
    // retried by the user's next action after the lease settles.
    setStatus('locked', 'writer lease is being acquired')
    return { ok: false, verified: false, error: 'writer lease is being acquired' }
  }
  // 'held' and 'degraded' allow the write. 'degraded' means Web Locks are
  // unavailable — the lease module already logged a loud warning; the UI
  // banner (PR 4) surfaces it. 'not-required' should not occur when
  // encrypted, but allow conservatively (the session guards above already
  // handled lock/unlock state).
}
```

Warning latches (`wasLeaseDeniedWarned`/`markLeaseDeniedWarned`) follow the
existing `lockedWriteWarned` pattern — log once per denial, reset on
successful write. These latches live in `canonical-storage-write-routing.ts`
(which has room, currently 117 lines).

### 3. File size impact

| File | Before | After | Delta |
|------|--------|-------|-------|
| `canonical-storage-write.ts` | 446 | ~360 | −86 (guards extracted) |
| `canonical-storage-write-guards.ts` | — | ~120 | +120 (new) |
| `canonical-storage-write-routing.ts` | 117 | ~135 | +18 (lease latches) |

All files stay under the 450 warn threshold.

### 4. Test strategy

**Fail-first (LESSON-041):**
1. Write a test: lease status 'denied' + encryption on → canonical write is refused
2. Run against unfixed code → test FAILS (write succeeds — the defect)
3. Implement the gate → test passes
4. Re-inject the defect (remove lease check) → test fails again
5. Restore → test passes

**Guard extraction verification:**
- All existing `canonical-storage-write.test.ts` tests pass unchanged
- All existing `at-rest-*.test.ts` tests pass unchanged
- The extraction is behavior-preserving: same guards, same order, same
  side-effects

**New tests:**
- Lease 'denied' + encrypted → write refused with correct error
- Lease 'acquiring' + encrypted → write refused
- Lease 'held' + encrypted → write proceeds
- Lease 'degraded' + encrypted → write proceeds (with warning already logged)
- Lease 'not-required' + encryption off → write proceeds (lease check skipped)
- Lease denial warning logged once, not on every keystroke
- Guard extraction: each existing guard still refuses in its scenario

**Real-browser (canary):** recorded in the plan after implementation —
two-tab scenario with a real corpus, evidence attached to the PR.

## Verification

- Full suite: 4522 passed, 0 failed (354 files)
- Lint: zero warnings | Typecheck: pass
- File sizes: write.ts 389 (was 446), guards.ts 152 (new), routing.ts 129
- Existing canonical-storage + at-rest tests: 38 passed unchanged
  (behavior-preserving extraction verified)
- Fail-first (LESSON-041): removing the lease gate fails 3 tests
  (denied, acquiring, warning latch); restored fix passes all 11
- Guard module tests: 11 passed (5 existing guards + 6 lease gate scenarios)

## Files

| File | Change |
|------|--------|
| `src/lib/studio/canonical-storage-write-guards.ts` | NEW — extracted guards + lease gate |
| `src/lib/studio/canonical-storage-write-guards.test.ts` | NEW — 11 tests |
| `src/lib/studio/canonical-storage-write.ts` | Guards extracted, calls `checkWriteEligibility()` |
| `src/lib/studio/canonical-storage-write-routing.ts` | Lease denial warning latches |
| `src/lib/studio/canonical-storage-write.test.ts` | Existing tests unchanged (verification) |

## Out of scope (later PRs)

- PR 4: UI banner distinguishing read-only from unlocked; degraded-mode warning
- PR 5: real-browser two-tab E2E tests with a real corpus (canary stage)
