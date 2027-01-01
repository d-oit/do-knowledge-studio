# Plan 291 — Serialize auto-backup writes across entry points (#1506)

Status: **Done**

## Problem

Scheduled (`use-auto-backup.ts`) and manual (`auto-backup-panel.tsx`) runs
both call `runAutoBackup` independently. With a frozen clock, overlapping
invocations listed the same empty folder, reserved the same archive name,
and shared the same staging path. One write replaced the other; both returned
`ran: true`, and verification accepted the other invocation's valid archive.
The saved signature could then suppress the next needed backup.

## Fix

- `src/lib/backup/auto-backup-lock.ts` (new): shared exclusive section
  `withAutoBackupLock`. Same-tab callers queue in-process first, then take the
  origin-scoped Web Lock `dks-auto-backup-write` for cross-tab exclusion.
  Missing or rejected Web Locks fall back to the in-process queue.
- `src/lib/backup/auto-backup-runner.ts`:
  - Runs all gates, name reservation, staging, verification, promotion,
    rotation, and the success callback inside the exclusive section.
  - Staging names carry a per-invocation run ID, so cleanup only touches the
    invocation's own staging file.
  - Staging and promoted read-backs must equal the intended archive bytes
    before verification/success; a different valid archive fails and never
    deletes another writer's final file.
  - Re-checks permission, readiness, destination, and latest settings inside
    the lock (`getCurrentDirectory`, `getLatestSettings`, `onSuccess`).
  - Folder identity fails closed (`destination-changed`) when two handles
    cannot be proven the same.
  - New skip reason `destination-changed` when the connected folder changed
    while a run was queued.
- `src/lib/backup/auto-backup-support.ts` (new): staging token, removal, folder
  identity, locked destination re-baseline/settings refresh, and post-run
  settings advancement shared by the runner and both callers.
- `use-auto-backup.ts` and `auto-backup-panel.tsx`: pass destination/settings
  re-check callbacks. Destination re-baselining and settings advancement
  (last run, signature, destination, last-run handle, timestamp) run inside
  the lock, not before it.
- `src/lib/i18n/messages/auto-backup.ts`: truthful manual-run message for
  `destination-changed`.

## Tests

- `auto-backup-runner.test.ts`: overlap with frozen clock and paused first
  write -> distinct names and bytes; valid-but-different read-back rejected;
  another writer's final file kept; failed write preserves previous archive
  and run state and releases the lock; scheduled + manual overlap with
  settings committed inside the lock, retention keeps both archives; queued
  scheduled run skips after manual commit; disconnect, destination change,
  and readiness re-check while queued.
- `auto-backup-lock.test.ts` (new): in-process serialization with inline mock
  Web Locks, rejected Web Lock fallback, lock release on thrown operation.
- `auto-backup-panel.test.tsx`, `use-auto-backup.test.tsx`: updated for the
  locked `onSuccess` contract and destination re-check.
- Preserves #1329 (rotation, clock rollback, collision naming) and #1455
  (staged verification, read-back, identity, plaintext acknowledgment)
  coverage.

## Verification

- Focused suites: `auto-backup-runner.test.ts` (49), `auto-backup-lock.test.ts`
  (4), `auto-backup-panel.test.tsx` (14), `use-auto-backup.test.tsx` (7) green.
- Lint, typecheck, and build results recorded in the task report.
