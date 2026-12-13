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
4. **Runs** are gated by `isBackupDue` (injectable clock) **and** a versioned
   corpus signature (`v2:` prefix) that fingerprints every persisted component
   over its full JSON — full entity and claim records (so a same-timestamp
   record replacement re-arms the gate), graph, mind map, links, tags, saved
   graph views, and custom type definitions; volatile export metadata
   (`exportedAt`/`appVersion`) never enters the fingerprint. The signature is
   computed once per runner invocation, only when a run is due, and is
   returned in the outcome so settings advance reuses it — never on the
   typing path. A legacy signature never matches the `v2:` form, so the first
   run after this change takes one fresh backup and re-baselines.

   Every run is further gated on **workspace readiness** (issue #1328):
   completed zustand hydration (`persist.hasHydrated()` /
   `onFinishHydration`), no hydration refusal (`hydration-guard`), and an
   at-rest session that is neither locked nor mid-migration — archiving while
   a workspace is refused or locked would publish temporary seed data over a
   valid archive. Readiness is re-checked after the async directory access
   and again immediately before the write/rotation phase (a readiness
   callback passed to the runner); runs made stale by a workspace change
   while directory access is pending are cancelled, and a due check runs
   after hydration completes or the session unlocks. Triggers: after
   readiness on mount, `visibilitychange → hidden`, hydration completion,
   and unlock — never during typing; never blocking.

   Schedule state is **destination-specific** (issue #1331):
   `lastRunDestination` records the folder a run wrote into; when the
   connected folder differs, `lastRunAt`/`lastSignature` are invalidated so
   the schedule re-baselines, manual "Back up now" runs bypass the unchanged
   check (permission, readiness and empty-corpus gates stay), and settings
   advance only when the run's destination still matches the connected folder
   — a late completion for folder A must not mark folder B as backed up.
5. **Rotation** applies `rotationVictims` inside the chosen directory, but
   only over **strictly generated** archive names
   (`dks-backup-YYYYMMDD-HHmmss.dksb` plus `-N` disambiguators for same-second
   runs, `MANAGED_ARCHIVE_PATTERN`); user-renamed copies and unrelated files
   are never deleted (issue #1329). A same-second or clock-rollback collision
   is resolved before writing: the directory is listed first and the first
   free `-N` name is reserved, so an existing archive is never truncated. The
   just-written archive reserves one retention slot — it is excluded from
   deletion and only `keepLast - 1` older managed archives are retained;
   when the reservation fills the entire budget (`keepLast=1`) rotation
   deletes nothing. Cleanup failures are reported separately
   (`cleanupFailed` in the outcome → warning toast) and never invalidate the
   freshly written backup, while a failed write never triggers any deletion.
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
