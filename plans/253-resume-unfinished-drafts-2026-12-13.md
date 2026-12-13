# Plan 253 — Resume unfinished new-note drafts (2026-12-13)

**Issue**: #1340 · **Status**: Implemented, in review

## Context

`useEditorDraft` (#1336/#1348) already autosaves new-note drafts under random
ids with `entityId: null`, and `listAllDrafts()` exists with no production
caller — but nothing surfaces them. A user who writes an untitled note and
navigates away (or reloads) has no way to find the draft again from Home or
the command palette, and no way to discard it deliberately.

## Design decisions

- **Storage query (`draft-storage.ts`)**: `listUnfinishedNewNoteDrafts()`
  filters validated `listAllDrafts()` records to new-note drafts
  (`entityId: null`) with meaningful text (name, content, or description
  non-blank) and orders by `updatedAt` descending. Encrypted workspaces yield
  nothing because `loadDraft` refuses plaintext reads there — the section can
  never surface stale plaintext drafts. Malformed records are already dropped
  (and removed) by `loadDraft`, so a broken entry cannot break the list.
- **One-shot resume selection (store)**: `pendingResumeDraft` +
  `startResumeDraft()`/`clearPendingResumeDraft()` in the entities slice
  mirror the `pendingEntityName` handoff. The selection is not persisted
  (outside the hydration partialize whitelist).
- **Original-id adoption (`use-editor-draft.ts`)**: the mount initialization
  effect consumes a pending selection through a ref mirror (so field typing
  never re-runs it), and a subscription effect handles requests raised while
  the editor is already mounted (palette over an open draft) with an
  already-adopted guard. Adoption keeps the draft's ORIGINAL storage id — so
  autosave, the unmount flush, and the commit flow's forget-before-remove all
  address the record the user resumed — initializes every field before
  autosave arms, and reports `saved`. The outgoing editor's pending tail
  flushes into its OWN draft first (same keep-draft semantics as the unmount
  flush, #1336), never onto the adopted record.
- **Home section (`resume-drafts-section.tsx`)**: rows show title-or-preview
  (shared `draftDisplayLabel`), relative time (shared `formatRelativeTime`,
  extracted from home-view), and Resume/Discard buttons (44px targets,
  keyboard-operable). Discard is confirm-gated (`ConfirmDialog`,
  destructive). The editor is not mounted from Home, so removing the record
  there is the single-writer case of the #1336 forget-before-remove contract.
  The section renders nothing while empty and reads drafts only after mount
  so the hydration pass matches the server render.
- **Command palette**: a "Resume draft" group lists the same records, read
  fresh on each open (after the closed-palette early return, so the server
  render never touches storage); selecting resumes the draft.

## Boundaries respected

Untouched per the parallel-PR boundary: `library-view.tsx`,
`library-entities.tsx`, `library-property-table.tsx`, `timeline-view.tsx`,
`saved-searches.ts`, `hydration.ts`, `lib/backup/*`, `schema.ts`.

## Verification (2026-12-13)

- `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
  `pnpm run test`, `pnpm run build` (zero warnings), and
  `./scripts/quality_gate.sh` all pass.
- LESSON-041: each defect was re-injected and its pinned tests watched fail,
  then restored and watched pass: resume adopting a fresh id instead of the
  draft's (id-preservation test fails), discard updating UI state without
  removing the record (storage assertion fails), empty entries rendered
  (storage + section tests fail), and encrypted reads returning plaintext
  (storage, section, and palette tests fail).
- E2E (chromium, production mode `PLAYWRIGHT_PRODUCTION=1`): 29 passed across
  `e2e/home.spec.ts`, `e2e/command-palette.spec.ts`, `e2e/editor.spec.ts`
  including the new resume/discard/palette/id-preservation flows. Dev-mode
  (`next dev`) runs the same specs 28/29: the one failing flow was traced to
  the sandbox browser's instrumentation rewriting `crypto.randomUUID` and
  localStorage draft records mid-flow (record ids become foreign word ids and
  one record was emptied between Home and the editor), not to repository code.
