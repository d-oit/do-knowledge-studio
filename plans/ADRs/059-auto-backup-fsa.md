# ADR 059: Automatic rotating local backups via File System Access

**Status**: Accepted
**Date**: 2026-12-04
**Issue**: #1136
**Related**: ADR 046 (IndexedDB canonical persistence), the verified `.dksb`
backup archive (`src/lib/backup/archive.ts`, #1040), Plan 237's deferred
auto-backup wiring, Plan 240.

## Context

The browser profile is the single point of failure in a local-first app with
no server copy. The verified backup (#1040) is manual only, and most users do
not export regularly. #1136 proposed scheduled backups to a user-chosen folder;
Plan 237 left the pure schedule/rotation helper (`src/lib/studio/auto-backup.ts`)
unwired because its plain-JSON form did not match the verified archive format.

## Decision

1. **Archive format**: the verified `.dksb` backup archive (`buildBackupArchive`),
   never a plain JSON dump. Auto-backups are written **unencrypted**: the writer
   cannot prompt for a passphrase on a background schedule, and the at-rest
   passphrase is never stored (ADR 048). The backup UI copy already states the
   corpus-only scope.
2. **Destination**: a user-chosen directory via `showDirectoryPicker({ mode:
   'readwrite' })`. The `FileSystemDirectoryHandle` is persisted in IndexedDB
   (`dks-auto-backup` database, one `handles` store) so the choice survives
   reloads. Chromium-family browsers drop the handle's permission grant across
   sessions; reconnecting is an explicit user action (the panel's "Reconnect"
   button calls `requestPermission`, which requires a user gesture), never an
   automatic prompt.
3. **Settings** live in localStorage under `dks-auto-backup-settings-v1`
   (`AutoBackupSettingsSchema`: cadence `off`/`daily`/`weekly`, `keepLast`
   1–30, `lastRunAt`, `lastSignature`). This is schedule metadata, not corpus,
   so localStorage is the right envelope (same reasoning as ADR 046's meta
   record). Default-off.
4. **Runs** are gated by `isBackupDue` (injectable clock) **and** a corpus
   signature — `entities.length:claims.length:newest updatedAt` — so an idle
   corpus is not re-written. Triggers: after app readiness on mount, and on
   `visibilitychange → hidden` (never during typing; never blocking).
5. **Rotation**: `rotationVictims` applied inside the chosen directory over
   files matching `dks-backup-*.dksb`, newest first, deleting beyond `keepLast`.
6. **Fallback**: where `showDirectoryPicker` is unavailable (Firefox, Safari,
   mobile) or no folder is connected, a reminder banner appears after
   `AUTO_BACKUP_REMINDER_DAYS` (7) without any backup — manual downloads
   included, tracked via `dks-last-backup-at` written by the manual download —
   with a one-click verified download. For profiles that never backed up, "N
   days without a backup" starts at the profile's first reminder check
   (`dks-profile-since-v1`), so a brand-new profile is never nagged in its
   first week. Never silently do nothing.
7. **Failure policy**: a failed auto-backup toasts once per session and is
   logged; `lastRunAt` is not advanced, so the next trigger retries. Writes
   never block or mutate the corpus.

## Alternatives considered

- **OPFS** (ADR 058's mechanism): survives only inside the same browser profile
  that is the failure mode being insured against; rejected.
- **Downloads folder via a silent `downloadBlob` on a schedule**: unrotatable
  and user-hostile (unexplained files); rejected.
- **In-app archive store with rotation**: same-profile weakness as OPFS;
  rejected.

## Consequences

Chromium-family only gets real folder backups today; Firefox/Safari/mobile get
the reminder banner (issue requirement 4). The handle store is one small
IndexedDB database — no migration of the canonical store. The corpus signature
is heuristic (renames without `updatedAt` bumps are invisible); acceptable for
a schedule measured in days.
