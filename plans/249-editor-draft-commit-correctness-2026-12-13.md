# Plan 249 — Editor commit and draft-correctness fixes (2026-12-13)

**Issues**: #1335, #1336 · **Status**: Implemented, in review

## Context

Two verified editor defects:

- **#1335 (double save duplicates a note)**: `commitSave` minted
  `crypto.randomUUID()` per save for a new note and never bound the editor to
  the created id; saves without mentions left the editor open on a stale
  unbound form, so a second "Save to library" created a second entity with a
  different id, while mention-bearing saves navigated to the library —
  inconsistent behavior between the two content types.
- **#1336 (draft lifecycle)**: the debounced draft effect scheduled a write on
  mount for pristine state; the unmount flush effect depended on `flushDraft`
  (whose identity changes with every field), so each keystroke also triggered
  a synchronous flush; after a discard or commit removed the draft, the
  outgoing cleanup re-wrote it (discarded edits resurrected on reopen); and
  `saveDraft` returned normally while the workspace was encrypted while the
  hook set `saved` unconditionally — an honest-looking but unrecoverable
  indicator.

## Design decisions

- **Create binds, never navigates (#1335)**: after the first successful
  creation the hook adopts the committed id (`adoptCommittedEntity`, wired to
  `startEdit`), so the app-shell editor key remounts the form bound to the new
  entity and the save button flips to "Commit changes". With or without
  mentions the user stays in the editor for continuous writing; a synchronous
  `lastCreatedIdRef` guard keeps saves landing before the re-render on the
  same id. `commitEntities` stays void — the caller derives and adopts the
  surviving id it just built. Created vs updated announcements follow
  `isCreate`, not the stale `editing` snapshot.
- **Baseline-based drafts (#1336)**: `useEditorDraft` moved to
  `src/components/studio/use-editor-draft.ts` with a baseline of what storage
  already reflects (restored draft > stored entity > values a commit wrote
  through). Pristine mounts, binds, and unmounts write nothing; the unmount
  flush is registered once with an empty dependency list and reads the latest
  values through refs, so it flushes only genuinely pending edits.
  `forgetDraft()` invalidates the pending timer, id, and baseline before the
  caller removes the record (discard and commit paths), so the outgoing flush
  cannot resurrect the draft. Entity upserts that keep the id re-baseline via
  the debounce effect's re-derive branch (id forgotten by the commit), never
  via a draft reload, so a revision restore cannot be overwritten by a stale
  draft.
- **Honest statuses**: `saveDraft` returns `{ status: 'written' |
  'skipped-encrypted' | 'error' }` and never throws; encrypted workspaces
  report a distinct session-only status (never `saved`, never a plaintext
  write), quota/validation failures report an error while the form stays
  editable. Status copy moved to `src/lib/i18n/messages/editor.ts` via
  `makeT`; the live region distinguishes unsaved library changes, a
  recoverable draft, session-only editing, and failure.

## Boundaries respected

Untouched per the parallel-PR boundary: `library-view.tsx`,
`library-entities.tsx`, `library-property-table.tsx`, `timeline-view.tsx`,
`store.ts`, ui-slice, `home-view.tsx`.

## Verification (2026-12-13)

- `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
  `pnpm run test` (3,915+ green), `pnpm run build` (zero warnings), and
  `./scripts/quality_gate.sh` all pass.
- LESSON-041: the new tests were first run against the unfixed code (14
  failures with the defect reasons), and each defect was re-injected after the
  fix to watch its pinned test fail again: duplicate per-save ids, missing
  adopt (`startEdit` never called), pristine debounced write, forget-less
  flush resurrection, encrypted `saved` instead of `session-only`,
  per-keystroke synchronous flush, and `saveDraft` throwing instead of
  returning a result.
- E2E: `npx playwright test e2e/editor.spec.ts
  e2e/hydration-mismatch.spec.ts e2e/crud-workflow.spec.ts
  --project=chromium` — see the PR description for the recorded result.
