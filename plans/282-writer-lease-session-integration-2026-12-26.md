# Plan 282 — Writer lease session lifecycle integration (#1453, PR 2)

Status: **Done**

## Problem

The writer lease module (Plan 281) exists but is not connected to the
at-rest session lifecycle. Nothing acquires the lease on unlock, releases it
on lock/disable/teardown, or revalidates the session epoch after the async
acquisition completes.

## Fix

New module `src/lib/studio/writer-lease-session.ts`:

- `bindWriterLeaseToSession(deps?)` — subscribes to at-rest session changes
  and synchronizes the writer lease:
  - Session `unlocked` → acquire the lease (with pre-acquisition
    revalidation that encryption is still enabled)
  - Session `locked`/`off`/`transitioning` → release any held lease
  - `pagehide` → release (tab teardown must not hold the lease)
  - Returns an unbind function that releases and detaches all listeners
- **Epoch checks** after the async acquisition: if a newer sync started
  (generation mismatch) or the session changed (no longer unlocked) while
  the acquisition was pending, the just-acquired lease is released
  immediately rather than letting a stale tab write.
- `getWriterLeaseStatus()` — returns `not-required` | `acquiring` | `held` |
  `denied` | `degraded` for the write path (PR 3) and UI banner (PR 4).
- Closure-scoped state per binding for test isolation.

**Initialization**: wired into `AppShell` via a `useEffect` with dynamic
import. Deliberately NOT initialized from `store.ts` — the store module is
imported directly by unit tests, and auto-initializing there caused 25
at-rest test failures (the binding subscribed to session changes and
acquired locks during unrelated test scenarios). AppShell is client-only
and never rendered in those tests.

## Tests (fail-first, LESSON-041)

10 tests covering: no acquire when encryption off; acquire on unlock;
release on lock; release on disable; denied status; pagehide release;
unbind cleanup; epoch check (session locks mid-flight); epoch check
(encryption disabled mid-flight); server-side no-op.

**Re-injected the defect** (removed both epoch checks): 2 tests failed.
Restored the fix; all 10 pass.

## Verification

- Full suite: 4511 passed, 0 failed (353 files)
- Lint: zero warnings | Typecheck: pass
- writer-lease-session.ts: 162 lines | AppShell: 392 lines (under 450)

## Files

| File | Change |
|------|--------|
| `src/lib/studio/writer-lease-session.ts` | New module: lifecycle binding + status getter |
| `src/lib/studio/writer-lease-session.test.ts` | 10 tests with mocked session/lease |
| `src/components/studio/app-shell.tsx` | useEffect binding via dynamic import |

## Later PRs (#1453)

- PR 3: gate the canonical write path on `getWriterLeaseStatus()`;
  read-only state enforcement for secondary tabs
- PR 4: UI banner distinguishing read-only from unlocked; degraded-mode
  warning
- PR 5: real-browser two-tab tests with a real corpus
