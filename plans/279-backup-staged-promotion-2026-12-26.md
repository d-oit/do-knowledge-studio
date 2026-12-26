# Plan 279 — Backup staged temp-file → verified promotion (#1455, PR 4)

Status: **Done**

## Problem

The runner wrote the archive directly to its final managed name, then read it
back and verified. Between the write and verification, a corrupt or
short-written file existed at a managed archive name — where rotation or a
later run could mistake it for a valid backup. A crash in that window left a
corrupt managed archive on disk.

## Fix

- Added `stagingFileName()` to `auto-backup-runner.ts`: derives a staging name
  (`.dks-staging-<fileName>.tmp`) that never matches `isManagedArchiveName`,
  so rotation and `reserveArchiveName` never see staging files.
- The runner now progresses **staged → check → verified → promoted**:
  1. Write to the staging name (not the final managed name).
  2. Read back and verify the **staged** file.
  3. On read-back or verification failure: delete only the staging file;
     the final managed name is never written.
  4. On success: promote by writing the **verified** content to the final
     managed name, then best-effort remove the staging file.
  5. On promotion write failure: clean up both the staging file and any
     partial final file.
- Rotation still runs only after verification passes, and only managed names
  are eligible.

## Tests (fail-first, LESSON-041)

- 5 new PR 4 tests: final name never written on verification failure;
  final name never written on staging read-back failure; staging→promotion
  write order on success; both names cleaned up on promotion failure;
  staging name never matches the managed pattern.
- Updated existing verification/rotation tests for the staging file in
  `written`/`removed` arrays; test mock `listArchives` now filters by
  `isManagedArchiveName` (matching the real implementation).
- Updated `use-auto-backup.test.tsx` mock: `listArchives` filters managed
  names; added `managedWrites()` helper for assertions.
- **Re-injected the old direct-write behavior**: 12 tests failed, including
  the core PR 4 assertions. Restored the fix; all 34 runner tests pass.

## Verification

- Full suite: 4480 passed, 0 failed (349 files, 1 skipped)
- Lint: zero warnings | Typecheck: pass | Build: pass
- Runner: 335 lines (under 450)

## Files

| File | Change |
|------|--------|
| `src/lib/backup/auto-backup-runner.ts` | `stagingFileName()` export, staged→verified→promoted write path |
| `src/lib/backup/auto-backup-runner.test.ts` | 5 new PR 4 tests, updated existing tests + mock |
| `src/components/studio/views/use-auto-backup.test.tsx` | Mock `listArchives` filter, `managedWrites()` helper |

## Remaining #1455 work (future PRs)

- Explicit plaintext/encrypted choice for at-rest workspaces (UI confidentiality notice)
- Writer coordination (#1453) — separate data-loss issue
