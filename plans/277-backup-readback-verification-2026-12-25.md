# Plan 277 — Backup read-back verification (#1455, PR 1)

Status: **Done**

## Problem

`runAutoBackup` wrote the archive and returned success after `writable.close()`
without reading the file back. A short write, silent truncation, or post-close
corruption would report `ran: true`, advance `lastSignature`, and rotate away
the previous valid archive — all on an unverified artifact.

## Fix (PR 1: read-back verification)

- Added `readArchive` and `verifyArchive` to `AutoBackupDeps` (injectable, so
  tests can simulate read-back failure and corrupt writes).
- After `writeArchive`, the runner reads the file back and runs it through
  `verifyBackupArchive` — the same verification the restore path uses.
- On read-back failure or verification rejection: returns
  `{ ran: false, reason: 'verification-failed', verificationFailed: true }`
  and **skips rotation** — the previous valid archive is never evicted by an
  unverified new one.
- Rotation only runs after verification passes.

## Out of scope (future PRs)

- `isSameEntry()` directory identity (same-name different-handle detection)
- Explicit plaintext/encrypted choice for at-rest workspaces
- Staged → verified file promotion (temp file + rename)

## PR 2 (this PR): canonical write settling gate

- `use-auto-backup.ts`: `isWorkspaceReadyForBackup()` now also checks
  `getCanonicalStorageStatus().mode !== 'write-failed'`
- `runOnce` awaits `whenCanonicalWriteSettles()` after directory load and
  before corpus snapshot, then re-checks readiness — a backup taken mid-write
  could capture a state that never reached IndexedDB
- `verification-failed` is deliberately NOT in `isIgnorableSkip` — the user
  must be toasted when a backup fails verification

### PR 2 tests
- 1 new test: `isWorkspaceReadyForBackup()` returns false in write-failed state

## Files (PR 2)

| File | Change |
|------|--------|
| `src/components/studio/views/use-auto-backup.ts` | Settling gate, write-failed check, verification-failed toast |
| `src/components/studio/views/use-auto-backup.test.tsx` | New readiness gate test |

## Files

| File | Change |
|------|--------|
| `src/lib/backup/auto-backup-runner.ts` | New deps, verification step, new skip reason |
| `src/lib/backup/auto-backup-runner.test.ts` | Updated makeDeps, 4 new verification tests |
| `src/components/studio/views/use-auto-backup.test.tsx` | Updated mock deps |

## Verification

- 4 new tests: read-back called, read-back failure skips rotation, verification
  rejection skips rotation, corrupt write preserves previous archives
- Full suite: 4462 passed, 0 failed (350 files)
- Lint: zero warnings | Typecheck: pass
