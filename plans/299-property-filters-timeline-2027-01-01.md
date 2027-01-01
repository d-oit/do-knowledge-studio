# Plan 299 — Property filters and custom timeline dates (2027-01-01)

- **Status:** Implemented 2027-01-01
- **Issue:** #1461 — feat: filter by structured properties and plan with custom timeline dates
- **Branch:** `feat/property-filters-timeline-1461`
- **Builds on:** Plan 244 (#1344 custom-type properties), Plan 242 Wave 3 (ADR 062),
  #1337 (library ordering), #1339 (timeline filtered empty state), #1341/#1137
  (saved collections, ADR 060).

## Goal

Turn the structured properties a custom type already stores into retrieval and
planning fields: filter the Library by Status / priority / Due date, and place
Timeline markers on Created at, Updated at, or a compatible type-date property —
with one predicate pipeline behind both views and a versioned saved-view form.

## Waves

| Wave | Goal | Exit criterion |
| --- | --- | --- |
| 1 | Typed predicate model over the Plan 244 property registry: `equals`/`contains`/`empty`/`notEmpty` for text+url (select and boolean values are text, compared exactly), numeric equality/comparison, date `equals`/`before`/`after`/`between` at local calendar-day granularity, tolerant Zod boundary | `property-predicates.test.ts` (27 tests): empty vs unset vs unparsable, numeric boundaries, equal days, impossible calendar days, duplicates, stale fields |
| 2 | One shared pipeline (`entity-filter-pipeline.ts`) composing tag, description, and property facets with the active type's declared fields; used by the Library list, the advanced-filters badge, the saved-view counts, and the Timeline | `entity-filter-pipeline.test.ts` (9 tests); Library/Timeline suites green |
| 3 | Store state: `propertyPredicates` (persisted, additive envelope key) with reconciliation on type change and field deletion, plus an ephemeral removed-field notice | `store-property-filters.test.ts` (8 tests) incl. reload and corrupt-filter tolerance |
| 4 | UI: per-field predicate rows in Advanced Filters (kind-driven operator menu, date presets, per-field clear, badge count, removal notice) | `library-property-filters.test.tsx` (8 tests) |
| 5 | Timeline: date-source control (created/updated/date field), "Without selected date" recovery group, claim timestamps kept distinct, shared facets applied | `timeline-date-sources.test.ts` (12) + `timeline-date-source-ui.test.tsx` (7) |
| 6 | Saved views: versioned `propertyFilter { version, typeId, predicates }`, omitted when inactive so pre-Plan-299 collections re-serialize byte-identically; named refusals for unknown version/type/field | `saved-search-property-filter.test.ts` (14 tests) |

## Design decisions

- **No second filtering implementation.** `buildEntityFilter` is the only
  definition of "does this entity pass the advanced facets"; the Library list,
  the badge count, the saved-collection counts, and the Timeline all call it.
  Type filtering stays where it already lived (search path / timeline scope).
- **Filters are chrome, not corpus.** The persisted predicate list is a tolerant
  Zod transform (`z.unknown().transform(sanitizePropertyPredicates)`), so one
  malformed predicate degrades to "no predicate" instead of rejecting the
  persistence envelope and quarantining the library.
- **Nothing hidden.** A predicate the active type cannot answer is *removed with
  a reason* (`unknown-field`, `operator-not-supported`, `missing-value`), the
  store records the removed field ids on the type change itself, and the panel
  renders a `role="status"` explanation.
- **Dates are calendar days, not instants.** `yyyy-mm-dd` parses through its
  parts, so `2026-03-15` is March 15 in every timezone; impossible days
  (`2026-02-31`) are rejected instead of rolling into March.
- **Versioned saved form.** `propertyFilter.version` is validated as an integer
  at the storage boundary (rejecting it there would cost the corpus) and checked
  against `PROPERTY_FILTER_SCHEMA_VERSION` when a view is applied.
- **No new field kinds.** The issue's non-goals exclude a new property editor or
  table, so `boolean`/`select` behaviour is exact-match `equals` over the
  existing text values; operators are derived from `CUSTOM_FIELD_KINDS`, so a
  future kind plugs in through `PROPERTY_OPS_BY_KIND`.
- **No dynamic index in the new UI.** The first revision keyed the operator and
  date-preset copy through two constant `Record`s (`OP_LABEL_KEYS[op]`,
  `PRESET_LABEL_KEYS[preset]`). Codacy flagged all three call sites as
  `ESLint8_security_detect-object-injection` on PR #1518, so both maps became
  exhaustive typed switches (`operatorLabelKey`, `presetLabelKey`) with no
  `default` arm — `strictNullChecks` reports TS2366 if a member is unhandled.
  `PROPERTY_OPS_BY_KIND[field.kind]` was the only other indexed lookup in
  `library-property-filters.tsx`, so it now goes through `propertyOpsForKind`
  (an exhaustive switch over `CustomFieldKind`), which is also what
  `reconcilePropertyPredicates` uses internally. Those three label `Record`s
  were the only dynamic-index sites in the new UI; the file contains no computed
  member access at all after the fix.

## Verification (2027-01-01)

- `pnpm run lint` — clean, zero warnings.
- `pnpm run typecheck` and `pnpm run typecheck:test` — clean.
- `pnpm exec vitest run` over the 14 touched/added suites — 178 tests pass;
  the wider `src/lib/studio/*.test.ts` + library/timeline view globs — 111 files
  / 1,441 tests pass at `--maxWorkers=2`.
- `node scripts/check-file-size.mjs` — gate passed (largest changed file 434
  LOC; the new predicate module is 357).
- LESSON-041: eight mutations re-injected, each failing its matching test — the
  date-only rollover guard, duplicate-field dedupe, missing-value rejection, the
  stale-predicate skip, the badge count excluding dropped predicates, the
  type-change reconciliation, the timeline date-source wiring, and the saved-view
  version check. The stale-predicate mutation initially survived; a direct
  matcher test was added until it failed.

## Codacy follow-up (PR #1518)

Three `ESLint8_security_detect-object-injection` findings on
`src/components/studio/views/library-property-filters.tsx:153,198,202`, fixed
per the sanctioned table in `agents-docs/GIT-WORKFLOW.md` (exhaustive typed
switch, not a suppression or a non-null assertion). Behaviour is unchanged: the
switch arms return the same copy keys in the same order. Exhaustiveness was
demonstrated, not assumed — deleting the `'between'` and `'this-month'` arms
makes `tsc -p tsconfig.app.json` fail with
`error TS2366: Function lacks ending return statement and return type does not
include 'undefined'` on both switches, then passes again once restored.

## Follow-ups

- **`store-persist.test.ts` is load-sensitive (pre-existing, not this plan).**
  Under full parallel load it fails a *different* assertion each run
  (`:172`, `:323`, `:388` observed); it passes alone and the whole glob passes at
  `--maxWorkers=2`. Reproduced on `origin/main` (`f8eae884`) with
  `src/lib/studio/*.test.ts`: two failures in
  `at-rest-security-review.test.ts`, then `store-persist.test.ts:388`, then
  `:323`. Needs a dedicated investigation (shared jsdom storage + dynamic
  re-imports), not a suppression.
- **No Playwright spec was added** for the new property rows, timeline date
  source, or the undated group. The unit/UI coverage asserts behaviour, not a
  real browser; keyboard navigation and the mobile drawer round trip are
  unverified end to end.
- `boolean`/`select` field kinds remain unimplemented (exact-match text covers
  the semantics); adding them is an editor + property-table change, tracked
  under Plan 242 Wave 3 remainder.
