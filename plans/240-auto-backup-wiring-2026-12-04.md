# Plan 240 — Auto-backup wiring (ADR 059, issue #1136) (2026-12-04)

**Scope:** Wire the built-but-unmounted auto-backup schedule/rotation helper
into the app per ADR 059: verified `.dksb` archives to a user-chosen folder
(File System Access), settings in the localStorage metadata envelope, rotation
in the chosen folder, reminder-banner fallback where the API is unavailable.
No canonical-store schema change; settings are metadata, so no schema-version
migration and no envelope change.

## Waves

| Wave | Work | Status |
| ---- | ---- | ------ |
| 1 | ADR 059 + settings persistence (`loadAutoBackupSettings`/`saveAutoBackupSettings`, safe-localStorage) + corpus signature helper + unit tests | Done |
| 2 | `src/lib/backup/auto-backup-store.ts` (IndexedDB `dks-auto-backup` handle store + permission helpers) + `auto-backup-runner.ts` (due + signature gate → `buildBackupArchive` → `createWritable` → rotate → advance settings) with fake-handle/fake-IDB unit tests | Done |
| 3 | Settings panel (`auto-backup-panel.tsx`: folder connect/reconnect/disconnect, cadence, keepLast, status, backup-now) + i18n messages + mounted in Settings; component tests | Done |
| 4 | App wiring (`use-auto-backup.ts`: mount + visibility-hidden triggers, failure toast once per session) and reminder banner (`auto-backup-reminder.tsx`, 7-day staleness incl. manual downloads via `dks-last-backup-at`); component tests | Done |
| 5 | E2E: settings roundtrip persists across reload (chromium); reminder banner shows on WebKit with a stale timestamp and not on a fresh profile | Done |
| 6 | CI gate repair: reminder needs a profile-age clock (`dks-profile-since-v1`) so never-backed-up profiles stay quiet for a week (had broken the fresh-profile durability spec via a same-named button collision); banner CTA renamed to "Download backup now"; workflows contract test updated for the #1260 ceiling | Done |

## Verification plan (falsifiable)

- Unit: auto-backup (settings roundtrip, signature, due-gate), store (fake
  IDB handle roundtrip), runner (skips when off/not-due/unchanged, writes and
  rotates when due, retries after failure without advancing `lastRunAt`),
  panel/reminder components.
- `pnpm run lint && pnpm run typecheck && pnpm run test` green; file-size gate
  green (no new file above 500; settings-view stays under its current 373).
- E2E `e2e/auto-backup.spec.ts` passes on chromium and mobile/tablet (banner).
