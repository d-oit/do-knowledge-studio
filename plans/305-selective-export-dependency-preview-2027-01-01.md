# Plan 305 — Explicit, encrypted selective export with a dependency preview (#1449)

**Status**: In progress — implementation branch `feat/selective-export-1449`
**Issue**: #1449 (`feat: add explicit, encrypted selective export with a dependency preview`)
**Origin**: Export view offers whole-library Backup/Portable/Markdown/HTML only;
`use-export-handlers.ts` snapshots every entity and every encoder reports download
success without consulting what the result actually contains.

## Goal

A user can choose *what* leaves this browser — explicit records, a tag subtree, or
an evaluated saved collection — see the resolved dependency consequences before the
first byte is built, export that same selection through **every** existing format
(including the password-encrypted reader), and read a completion message that
matches the real result: nothing skipped, or exactly what was skipped and why.
Whole-workspace backup remains a separate, unchanged path and the default.

## GOAP decomposition

Actions are ordered; `deps` names the actions that must be `done` first.

| # | Action | deps | Output | Exit criterion |
|---|--------|------|--------|----------------|
| A1 | Define the scope/dependency model and pure resolver | — | `src/lib/export/selection.ts` | Resolver is total, never falls back to the full workspace, and returns identity-equal payloads for `workspace` |
| A2 | Evaluate a saved collection to an entity-id domain | A1 | `src/lib/export/saved-search-scope.ts` | Same predicates and lexical pass as the Library's collection counts (`entityMatchesSavedSearch` + `search`) |
| A3 | Define the honest result model + copy | A1 | `src/components/studio/views/export-result.ts`, `export-result-copy.ts` | A result with skips can never produce the complete-success copy |
| A4 | Wire scope + policy through the handlers | A1, A3 | `use-export-handlers.ts` | All seven formats and the encrypted path build from the resolved payload; empty scope refuses instead of exporting |
| A5 | Scope panel with live preflight | A2, A3 | `export-scope-panel.tsx` | Included/excluded/stub/missing counts and the lossy warning are visible before the export runs |
| A6 | Catalogue every string | A5 | `src/lib/i18n/messages/export.ts` | No user-visible literal in the new component or copy module |
| A7 | Verification | A4, A6 | this plan | lint, typecheck, typecheck:test, typecheck:e2e, targeted vitest; targeted Playwright run assessed (see "E2E decision") |

## Decisions

### D1 — Scope is a discriminated union, resolved once, consumed by every encoder

```ts
type ExportScope =
  | { kind: 'workspace' }
  | { kind: 'entities'; entityIds: readonly string[] }
  | { kind: 'tag'; tag: string }
  | { kind: 'saved-search'; entityIds: readonly string[] }
```

`resolveExportSelection(source, scope, policy)` returns one `ExportSelectionPlan`
carrying the scoped payload **and** the preflight evidence. Every handler
(JSON, Markdown, HTML, PDF, DOCX, OKF, encrypted) reads `plan` — there is no
per-format selection semantics to drift. The saved-collection scope stores the
*evaluated* id domain (A2), so the resolver stays pure and synchronous while the
matching itself still reuses the Library's own predicates.

This repository has no folder records. The nearest real grouping is a tag
subtree (`kind: 'tag'`) and a saved collection (`kind: 'saved-search'`); no
folder abstraction was invented, because a fake one would not survive a
round trip.

### D2 — Dependency policy: outgoing links retained as disclosed stubs by default

```ts
interface DependencyPolicy {
  outgoingLinks: 'stub' | 'drop'   // default 'stub'
  includeInboundLinks: boolean     // default false
}
```

- Claims always travel with their entity (an orphan claim is never exported).
- A retained outgoing link whose target is unselected becomes a **disclosed
  foreign-id stub** (`plan.stubbedLinks`), so the preview can name what is
  pointed at but not included.
- `'drop'` removes the link and records a skip — it is never silent.
- Inbound links (source unselected, target selected) are excluded unless the
  user asks for them; they are counted as an exclusion, not a skip.
- Graph/mind-map nodes and edges are pruned to the selection and counted.
- Tag records survive only when an included entity uses them.
- Attachment blobs are not part of any export (unchanged), disclosed in the
  preflight rather than implied.

### D3 — The workspace path is untouched

`{ kind: 'workspace' }` returns the source arrays by reference, no skips, and
`empty: false`. The existing encrypted export keeps
`buildJsonExport → encryptData → buildEncryptedReaderHtml` and still refuses an
empty/mismatched password: selecting less never weakens encryption, and a
scoped encrypted export has the same passphrase requirement as the full one.

### D4 — Completion copy is derived from the result, never from "we called download"

`ExportResult` records included/excluded counts, `skips` (missing selected ids,
policy-dropped links) and the stub count. Copy selection:

| Result | Toast | Copy |
|--------|-------|------|
| workspace, nothing skipped | success | existing per-format copy (unchanged) |
| scoped, nothing skipped | success | per-format copy + `N of M entities · K dependency stubs` |
| scoped with skips | **warning** | `Exported N of M entities — K records skipped` + one clause per reason |
| nothing in scope | **error**, no download | explicit "nothing selected", never a full-workspace fallback |

## Edge cases (acceptance criterion "handled without falling back to the corpus")

- Selecting none / empty tag / empty collection result → `plan.empty`, the
  handler refuses with an error toast and downloads nothing.
- A selected id that no longer exists (deleted in another tab, fold/unfold
  race) → `selectedMissingIds`, surfaced in the preview and in the result.
- Cancelling scoping (switching back to workspace) leaves the whole-workspace
  payload untouched, so the backup path cannot inherit a stale filter.
- Scoped files keep their original entity/claim ids, so stubs resolve on
  re-import; no new ids are minted and no import code changes.

## E2E decision

`e2e/` has no export-scope spec to extend: exports are only exercised
incidentally (`at-rest-encryption-durability`, `canvas-integrity`,
`view-hash-reload` download artifacts to fingerprint the corpus, and
`recovery-restore`/`markdown-import` drive the *import* surface). Extending one
of those would test this feature through a spec whose subject is a different
invariant. Per the issue constraint ("a real-browser test only if the existing
export e2e can carry it") this change ships unit + component coverage and
records the gap: a dedicated `e2e/selective-export.spec.ts` is the follow-up,
and this plan is the record.

Two existing Chromium specs were still run as regression evidence for what this
change *does* touch:

| Spec | Why it carries weight here |
| --- | --- |
| `e2e/touch-targets.spec.ts -g "export:"` | The panel adds radios, a checkbox list, a search field and two buttons to the Export view, whose 44×44px contract is measured per control (2 passed — light and dark) |
| `e2e/view-hash-reload.spec.ts` | It downloads the Export view's JSON artifact and asserts its fingerprint, so it exercises the handler rewritten in A4 end to end (1 passed) |

## Acceptance criteria → evidence

- [x] Explicit multi-selection, tag subtree and evaluated collection scope, with
      an outgoing-link choice — `selection.test.ts`, `export-scope-panel.test.tsx`
- [x] Inspectable preflight (included/excluded counts, stub targets, missing
      ids, lossy warning) before bytes are built — `export-scope-panel.test.tsx`
- [x] No unselected record content or metadata in any artifact — every encoder
      consumes `plan`; encrypted payload decrypts to the scoped JSON only
      (`use-export-handlers-scope.test.ts`)
- [x] Format behaviour documented and tested where it differs — handlers test
      covers all seven formats feeding from one plan
- [x] Empty selection/collection/tag handled without falling back to the corpus
      — `selection.test.ts`, `use-export-handlers-scope.test.ts`
- [x] Completion mirrors the real result — `export-result-copy.test.ts`
- [ ] Real-browser scope/encryption/import-binding coverage — deliberately not
      added here (see "E2E decision"); filed as the follow-up spec
- [x] No backend, no new persisted corpus, no provider call, at-rest untouched

## Fail-first evidence

Every guard below was watched failing against a re-injected defect before being
accepted (LESSON-041). Assertion text is quoted from the run.

| Injected defect | Test that failed | Assertion text |
| --- | --- | --- |
| `includedEntityIds` ignores the scope and returns every id (corpus fallback) | 15 of 18 in `selection.test.ts` | `expected '{"entities":[{"id":"e1","name":"Alpha…' not to contain 'SECRET-1449-do-not-export'`; `expected [ 'e1', 'e2', 'e3', 'e4' ] to deeply equal [ 'e2' ]` |
| `outgoingLinks: 'drop'` keeps the link instead of removing it | `drops outgoing links on request and counts what it removed` | `expected [ …(2) ] to deeply equal []` |
| Saved-collection text query ignored (domain silently widened) | 3 of 7 in `saved-search-scope.test.ts` | `expected [ 'e1', 'e2', 'e3' ] to deeply equal [ 'e2' ]`; `expected 3 to be 2` |
| `describeExportResult` always returns the success copy | `warns instead of claiming success when records were skipped`, `names both skip causes…` | `expected 'success' to be 'warning'` |
| Empty scope falls through to the full-corpus download | `refuses an empty scope instead of exporting the full corpus` | `expected "vi.fn()" to not be called at all, but actually been called 1 times` |

## Verification

```bash
pnpm run lint
pnpm run typecheck
pnpm run typecheck:test
pnpm run typecheck:e2e
pnpm exec vitest run src/lib/export/selection.test.ts \
  src/lib/export/saved-search-scope.test.ts \
  src/components/studio/views/export-result-copy.test.ts \
  src/components/studio/views/export-scope-panel.test.tsx \
  src/components/studio/views/use-export-handlers.test.ts \
  src/components/studio/views/use-export-handlers-scope.test.ts \
  src/components/studio/views/export-view.test.tsx
```
