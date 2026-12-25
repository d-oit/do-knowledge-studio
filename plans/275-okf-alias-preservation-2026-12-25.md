# Plan 275 — OKF alias preservation across export, import, and shared lookup (#1465)

Status: **Done**

## Problem

Studio entities have `aliases` (`src/lib/studio/types.ts`), but the OKF export
pipeline dropped them at every stage:

1. **Export**: `CoreExportEntity` in `packages/dks-core/src/okf-export.ts` had
   no `aliases` field and `buildConceptDoc` never emitted them in frontmatter.
2. **Import service**: `ImportedEntityLike` in `okf-parse.ts` had no `aliases`
   field; `parseOkfImportBundle` dropped `concept.aliases`.
3. **PWA import adapter**: `src/lib/okf/import.ts` didn't map aliases onto the
   Studio `Entity`.
4. **Shared lookup**: `LibraryIndex.toEntityDoc` didn't pass aliases to the
   BM25 engine (which already supports them via `PwaEntityLike.aliases`), and
   `resolve()` only checked id/name, never aliases.

The parser (`parseConcept`) already read `fm.aliases` into `BundleConcept`, so
the read side was half-wired — export and import just never produced or
consumed the field.

## Fix

### `packages/dks-core/src/okf-export.ts`
- Added `aliases?: readonly string[]` to `CoreExportEntity`.
- `buildConceptDoc` emits `frontmatter.aliases` only when non-empty, so legacy
  alias-free bundles produce byte-identical output.

### `packages/dks-core/src/okf-parse.ts`
- Added `aliases?: string[]` to `ImportedEntityLike`.
- `parseOkfImportBundle` maps `concept.aliases` onto the imported entity.

### `packages/dks-core/src/library-index.ts`
- `toEntityDoc` conditionally spreads `aliases` onto the `PwaEntityLike` doc
  (the shared BM25 engine already indexes them).
- Added `idsByAlias` map (lowercase key, deduped ids per concept).
- `resolve()` now checks: exact id → unique name → unique alias → absence.
  Name matches take priority over alias matches (deterministic, documented).
  Ambiguous aliases report candidate ids, same as ambiguous names.

### `src/lib/okf/import.ts`
- Maps `e.aliases` onto the Studio `Entity` when present.

## Resolution semantics (documented in code)

| Scenario | Behavior |
|----------|----------|
| Exact id match | Returns concept |
| Unique name (case-insensitive) | Returns concept |
| Multiple name matches | Error listing candidate ids |
| Unique alias (case-insensitive) | Returns concept |
| Multiple alias matches | Error listing candidate ids |
| Term is both a name and another's alias | Name wins (deterministic) |
| No match | "No concept found" error |

## Tests

- `okf-export.test.ts`: 3 new — alias frontmatter emission + round-trip,
  legacy byte-identical omission, Unicode/YAML-sensitive escaping
- `library-index.test.ts`: 6 new — alias-only search, case-insensitive
  resolve, ambiguous alias error, name-priority collision, absence error,
  duplicate alias dedup
- `import-services.test.ts`: 2 new — alias preservation, absence omission
- `src/lib/okf/import.test.ts`: 2 new — PWA adapter alias mapping

## Verification

- `pnpm --filter dks-core test`: 140 passed (was 129, +11 new)
- `pnpm --filter dks-cli test`: 201 passed
- `pnpm --filter dks-mcp test`: 23 passed
- `pnpm exec vitest run src/lib/okf/`: 23 passed
- `pnpm run lint`: zero warnings
- `pnpm run typecheck`: pass
