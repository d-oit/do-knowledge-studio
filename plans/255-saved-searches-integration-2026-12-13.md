# Plan 255 — Saved-searches integration (2026-12-13)

**Issues**: #1341 (wire saved searches into the Library, canonical store, and
verified backups) · **ADR**: 060 (still Proposed; this plan implements it) ·
**Status**: In review

## Context

ADR 060 designed saved searches ("collections") as durable user data next to
the corpus; Plan 241 wave 1 recorded the wiring decision and left waves 2–4 to
implementation. Nothing was persisted, backed up, or reachable from the UI.

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Envelope + store actions | Done | `savedSearches` on `PersistedEnvelopeSchema` (`.optional()` without a default, like `Claim.lastReviewedAt`, so a validation-only round trip of a pre-collection envelope stays byte-identical); hydration materializes an empty list; `addSavedSearch`/`renameSavedSearch`/`removeSavedSearch` slice actions reuse `SavedSearchSchema`, the 50-item cap, and 60-character names with case-insensitive uniqueness |
| 2 | Library surface | Done | Collapsed-by-default `SavedCollectionsStrip` (own file; library-view.tsx gains one import and one render line) with save-current-filter, apply, rename, delete; Library↔model mapping refuses unrepresentable combinations (description-only, >500-char query, multi-type, multi-tag, claim/conflict/recency facets) instead of dropping them; counts memoized and computed only while expanded — claims indexed once, one lexical BM25 pass per distinct query, no model downloads or remote calls |
| 3 | Verified backups + change detection | Done | `data/searches.json` payload file with required/optional inventory split (old three-file archives still verify; absent file restores `[]`); tampered or malformed `searches.json` fails verification; restore preview/compose carry collections in replace and merge; v2 `corpusSignature` gains the collection fingerprint; recovery snapshots carry the field and never delete collections a pre-ADR snapshot cannot know |
| 4 | Verification | Done | New suites: saved-search list mutations, Library mapping/counts, store actions, archive carriage, recovery carriage, strip component; LESSON-041 re-injections recorded below; lint/typecheck/test/build/quality gate green |
| 5 | Review remediation (d-oit review of PR #1352) | Done | Plan renumbered 252→255 (main took 252–254); ADR 060 moved to Accepted with the no-default amendment recorded; `BackupSource.savedSearches` narrowed to omit-only; signature input typed and absent/empty collections normalized; unknown stored type ids refused at apply via the live registry; `#1137`/`#1341` comment roles normalized; raw legacy-envelope pin added to the schema test; dedented `applyRecoverySnapshot` block re-indented; new `e2e/saved-collections.spec.ts` covers save/apply/rename/delete across reload and the download→restore round trip into a fresh profile |

## Falsifiable exit criteria

- [x] `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`, `pnpm run test`, and `pnpm run build` exit 0 with zero warnings.
- [x] `./scripts/quality_gate.sh` exits 0.
- [x] A pre-collection envelope validates and re-serializes byte-identically (schema test).
- [x] A legacy three-file archive still verifies and restores `savedSearches: []` (archive test).
- [x] Re-injected defects each fail their corresponding test before being restored (LESSON-041): signature without the collection fingerprint, verifier accepting a tampered `searches.json`, hydration dropping saved searches, counts recomputed on every render.

## Notes

- `e2e/search-and-filter.spec.ts`, `e2e/auto-backup.spec.ts`, and
  `e2e/recovery-restore.spec.ts` run against the strip; no e2e spec text
  collides with the new copy (grep evidence in the PR body).
- Deleting or renaming a collection never touches entities, claims, or
  history — the actions only mutate the collection list.
