# Plan 278 — Backup directory identity via `isSameEntry()` (#1455, PR 3)

Status: **Done**

## Problem

Destination identity and change suppression relied on the directory `name`
string alone (`auto-backup-runner.ts`, `use-auto-backup.ts`,
`auto-backup-panel.tsx`). Two distinct directories can share a display name;
a name match then suppresses a required first backup into the new directory
and prevents schedule re-baselining.

## Fix

- **`auto-backup-store.ts`**: added optional `isSameEntry()` to the
  `DirectoryHandle` type; added a separate IndexedDB record
  (`last-run-backup-dir`) persisting the handle the last successful run wrote
  into, with `loadLastRunBackupDirectory()` / `saveLastRunBackupDirectory()` /
  `clearLastRunBackupDirectory()`; added `compareDirectoryIdentity()` returning
  `true` (same), `false` (distinct), or `null` (unknown — no previous handle,
  `isSameEntry` unavailable, or comparison threw).
- **`auto-backup-runner.ts`**: added optional `isSameEntry` dep and
  `previousHandle` option. Destination matching is now identity-aware:
  - `previousHandle === undefined` → legacy name comparison (backward compat)
  - `previousHandle === null` → identity unknown → do NOT suppress
  - `previousHandle` set + `isSameEntry` available → delegate to it
  - `previousHandle` set + `isSameEntry` unavailable or throws → do NOT suppress
- **`auto-backup.ts`**: `rebaselineForDestination()` accepts an optional
  `identityMatches` parameter overriding the name comparison. `false` (distinct
  or unknown) triggers re-baselining even when display names match.
- **`use-auto-backup.ts`** and **`auto-backup-panel.tsx`**: load the last-run
  handle, compute identity, pass `previousHandle` to the runner, save the
  handle after a successful run, and use identity comparison (falling back to
  name only when identity is unknown) in the late-completion guard.
  `disconnect` now also clears the last-run handle.

## Tests (fail-first, LESSON-041)

- 5 new runner tests: distinct same-named handle runs; same handle suppresses;
  `isSameEntry` unavailable runs; no previous handle runs; legacy caller
  (no `previousHandle`) falls back to name comparison.
- 5 new store tests: last-run handle round-trip independent of connected
  handle; `compareDirectoryIdentity` returns null for missing previous handle,
  unavailable `isSameEntry`, and throwing `isSameEntry`; delegates to
  `isSameEntry` when available.
- Re-injected the old name-only comparison: exactly the 3 identity tests
  failed, proving they catch the defect. Restored the fix; all pass.

## Verification

- Full suite: 4474 passed, 0 failed (349 files, 1 skipped)
- dks-core: 140 passed | dks-cli: 202 passed | dks-mcp: 23 passed
- Lint: zero warnings | Typecheck: pass | Build: pass
- File-size gate: pass (largest changed file: panel at 448 lines, under 450)

## Files

| File | Change |
|------|--------|
| `src/lib/backup/auto-backup-store.ts` | `isSameEntry` type, last-run handle persistence, `compareDirectoryIdentity` |
| `src/lib/backup/auto-backup-store.test.ts` | 5 new tests |
| `src/lib/backup/auto-backup-runner.ts` | `isSameEntry` dep, `previousHandle` option, identity-aware matching |
| `src/lib/backup/auto-backup-runner.test.ts` | 5 new identity tests |
| `src/lib/studio/auto-backup.ts` | `rebaselineForDestination` accepts `identityMatches` |
| `src/components/studio/views/use-auto-backup.ts` | Identity wiring, last-run handle save, identity-aware late-completion guard |
| `src/components/studio/views/auto-backup-panel.tsx` | Same wiring for manual runs and folder selection |
| `src/components/studio/views/auto-backup-panel.test.tsx` | Mock new store functions |

## Out of scope (future PRs)

- Explicit plaintext/encrypted choice for at-rest workspaces
- Staged temporary-file → verified promotion without overwriting foreign files
