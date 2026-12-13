# Plan 247 — Auto-backup scheduling, rotation, and signature gates (2026-12-13)

**Issues**: #1328, #1329, #1330, #1331, #1334 · **ADR**: 059 §4/§5 (updated in
the same change) · **Status**: In review

## Context

Five verified defects let scheduled backups misbehave: they could archive seed
data during hydration, refusal, or lock (#1328); rotation could delete the
just-written archive or a user-renamed file and truncate on same-second
collisions (#1329); the change signature missed saved views and canvas data and
could not see same-timestamp record replacements (#1330); "Back up now" was
silently swallowed after a folder switch (#1331); and missing/invalid settings
re-armed unencrypted weekly exports (#1334).

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | #1334 settings safety: default off, boolean save, suggestion UI, save-failure warning, unencrypted disclosure | Done | `DEFAULT_AUTO_BACKUP_SETTINGS.cadence='off'`, `SUGGESTED_AUTO_BACKUP_CADENCE='weekly'`, `saveAutoBackupSettings` returns success, panel surfaces toast+inline alert and links to the encrypted export |
| 2 | #1330 versioned v2 signature over all persisted components | Done | `corpusSignature` fingerprints full entity/claim records, graph, mindMap, links, tags, graphViews, customEntityTypes; runner computes once per due run and returns it in the outcome; bench added |
| 3 | #1329 rotation safety: strict name matcher, collision-free naming, retention slot, cleanup-failure flag | Done | `MANAGED_ARCHIVE_PATTERN`, `reserveArchiveName`, `rotationVictims(..., protectedNames)`, `cleanupFailed` outcome; failed writes never delete |
| 4 | #1331 destination-aware schedule state | Done | `lastRunDestination` in settings (backward compatible), `rebaselineForDestination`, runner destination/`ignoreUnchanged` options, late-completion guards in hook and panel, every manual run gets a visible outcome |
| 5 | #1328 readiness gating in the hook | Done | Hydration/refusal/lock gates, re-check after directory access and before write via `isReady`, stale-run cancellation, due checks on hydration completion, recovery, and unlock |
| 6 | Verification | Done | Unit suites for settings/signature/rotation/runner/panel/hook; `pnpm run lint && typecheck && test && build` green; bench green; e2e spec updated for the new default |

## Falsifiable exit criteria

- [x] `pnpm run lint` and `pnpm run typecheck` and `pnpm run typecheck:test` exit 0 with zero warnings.
- [x] `pnpm run test` passes, including the new settings, signature, rotation, runner, panel, and hook suites.
- [x] `pnpm run test:bench` passes with the corpus-signature bench in its include list.
- [x] `pnpm run build` exits 0 with zero warnings.
- [x] Each new/changed test was made to fail against the unfixed behavior by re-injecting the defect, then restored (see PR body for the recorded runs).

## Notes

- The hook owns readiness gating; `app-shell.tsx` is intentionally untouched
  (parallel PR owns it).
- `keepLast=1` reserves the whole budget for the just-written archive, so
  rotation deletes nothing in that configuration (ADR 059 §5).
- e2e/auto-backup.spec.ts expectations were updated for the new safe default
  and the disclosure copy; the write/rotate path stays covered by unit tests
  with fake handles because Playwright cannot drive a real folder picker.
