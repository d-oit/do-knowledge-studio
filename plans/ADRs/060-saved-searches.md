# ADR 060: Saved searches (smart collections) persistence and surface

**Status**: Accepted (2026-12-14, via Plan 255 / PR #1352)
**Date**: 2026-12-04
**Issue**: #1137 (surface), Plan 237 wave 5 deferral, Plan 241
**Related**: ADR 046 (IndexedDB canonical persistence), ADR 048 (at-rest
encryption), #1058 saved graph views (the persistence precedent),
`src/lib/studio/saved-searches.ts` (built-but-unwired domain model).

## Context

The typed, Zod-validated saved-search model shipped in #1154
(`src/lib/studio/saved-searches.ts`: `SavedSearchSchema`, caps at 50
collections / 60-char names, `entityMatchesSavedSearch` predicate) but nothing
persists or renders it. Plan 237 wave 5 deferred the Library surface "pending
an ADR and a schema-version migration", assuming a version bump was needed.
Two earlier precedents contradict that assumption and settle the design:

- **Graph views** (#1058) and **synthesis proposals** (#1057) are user data
  persisted as `optional().default([])` fields on the canonical store envelope;
  neither bumped `CURRENT_SCHEMA_VERSION`. The envelope's Zod parse fills the
  default on old payloads, so an additive envelope field needs no migration.
- **Migrations** in this repo exist for per-record backfills (tags, links,
  timestamps), not for adding defaulted top-level fields.

## Decision

1. **Storage**: add `savedSearches: SavedSearchesSchema.optional()` to the
   canonical store envelope (`schema.ts`) — optional *without* a default, an
   accepted amendment (2026-12-14, Plan 255) to the originally proposed
   `.default([])`: materializing an empty list into stored bytes on every
   re-serialization of a pre-collection envelope is unnecessary churn, so old
   envelopes stay byte-identical under validation-only round trips and
   hydration materializes the empty list in the store. Saved searches are
   user data tied to the corpus: names and queries
   reveal topics, so they must encrypt under at-rest encryption (ADR 048) —
   which the envelope gives for free — and travel with backup/restore.
   localStorage would leak them past an at-rest lock and out of backups.
2. **No schema-version migration**. Additive optional+default envelope fields
   hydrate old envelopes to an empty list; `CURRENT_SCHEMA_VERSION` stays at 5.
   This supersedes the Plan 237 wave-5 note's "schema-version migration"
   assumption, with the graphViews/proposals precedents as evidence.
3. **Backup format**: a fourth checksummed payload, `data/searches.json`
   (`BACKUP_FILE_PATHS.searches`), carrying the saved-searches array. Restore
   treats the file's absence as an empty list, so archives written before this
   change (and third-party archives) stay restorable without a format-version
   bump. Manual downloads and auto-backups (ADR 059) both include it.
4. **UI surface (Library)**: a saved-searches strip listing collections with
   debounced live counts (predicate + engine query, computed off the render
   path per the module's contract); a "Save current search" action capturing
   the active query, mode and filters via `createSavedSearch`; click applies
   the collection (sets query/mode and filters results through the predicate);
   rename and delete inline. The 50-collection cap surfaces a toast, not a
   silent drop.
5. **Vocabulary**: the #1137 model stays the single filter vocabulary for
   collections (claim status, confidence, updated-within, has-conflicts). It is
   deliberately richer than the Library's column filters and than
   `GraphFilterSchema`; saved graph views keep their own shape.

## Alternatives considered

- **localStorage metadata envelope**: rejected — saved searches are user
  content, so they would survive outside the encrypted corpus and outside
  verified backups.
- **Schema bump + migration**: rejected — there is nothing per-record to
  backfill; the precedents show additive envelope fields hydrate safely.
- **Reuse `GraphFilterSchema`**: rejected — collections filter claims by
  status/confidence, which graph views never do; forcing one schema would
  weaken both.

## Consequences

The envelope grows by at most 50 small records. Counts for semantic/hybrid
collections need the embedding index; the UI degrades to lexical-only counting
while it rebuilds. Implementation is a follow-up (Plan 241 waves 2–4): envelope
field + store actions, Library surface, backup payload + restore tolerance —
each with unit and E2E coverage per the testing expectations.
