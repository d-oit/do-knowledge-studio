# Plan 248 — Canonical storage authority, verified restore, and import-outcome honesty (2026-12-13)

- **Status:** Implemented 2026-12-13
- **Goal:** Keep IndexedDB authoritative after a failed save and surface unsaved edits (#1326); keep the recovery snapshot until the exact restore has committed to verified storage (#1327); carry graph views and custom type definitions in recovery snapshots and the synchronous rollback (#1332); share honest import-outcome feedback between both import surfaces and offer a manual backup when no recovery copy would exist (#1333).
- **Related:** Issues #1326, #1327, #1332, #1333; ADR 028, ADR 046, ADR 048; Plan 162 #1.

## Waves

| Wave | Goal | Exit criterion |
| --- | --- | --- |
| 1 | Write path: per-write results, serialized queue, retry entry point, no legacy latch on write failure, null adapter = `unavailable` | canonical-storage unit tests: failed write keeps IndexedDB authoritative, later save lands there and rehydrates; retry lands the newest envelope |
| 2 | Verified async restore: `restoreFromRecovery` awaits the apply-triggered write, verifies record CONTENT, preserves the snapshot on failure/blocked/mismatch/supersession | recovery-restore-verification tests: deferred write keeps the key intact; swapped/equal-count content fails; retry consumes once |
| 3 | Snapshot completeness: `graphViews` + `customEntityTypes` in schema/build/apply, registry resync, rollback restores `graphViews` | recovery-snapshot-completeness tests incl. legacy snapshots without the keys |
| 4 | Outcome UX: shared `announceImportOutcome` for both import flows, backup-panel warning + pre-apply manual-backup offer, write-failed banner in the shell | component tests: warning on `backupPersisted:false`, exclusion offer, banner retry/export |

## Constraints

- Local-first only; the recovery snapshot stays localStorage metadata, with the encrypted-workspace exclusion intact (ADR 048 §5).
- Snapshot size limit (4 MiB) and TTL (24 h) retained unchanged.
- Max 500 LOC per file: `canonical-storage.ts` split into `canonical-storage-status.ts` + `canonical-storage-write.ts`; `recovery-helpers.ts` split into `recovery-snapshot-store.ts` (re-exported for existing importers, so `app-shell.tsx` needed no import edits).
- i18n: new scope `storage-status.ts`, extended `backup.ts`; reason-map copy shared from `export.ts`.
- No legacy latch on write failure; startup fallbacks (first run, IDB unavailable at read time, migration failure) keep the sticky behavior.

## Verification (2026-12-13)

- `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`, `pnpm run test`, `pnpm run build` — green, zero warnings (see gate output on the PR).
- Targeted e2e against the dev server in this workspace: `npx playwright test e2e/recovery-restore.spec.ts e2e/recovery-warning.spec.ts e2e/storage-health.spec.ts` — 64 passed (chromium + mobile + tablet; WebKit host deps installed via `npx playwright install-deps webkit`).
- LESSON-041: every new regression test was seen failing against the re-injected defect first (legacy latch restored in the write path, count-based verification restored in the restore path) before the fix was kept.
