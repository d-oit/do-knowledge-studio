# Plan 268 — Markdown export: shared grammar preserves custom type names (#1398) (2026-12-18)

**Source**: issue #1398 — `export-helpers.ts` HTML-escaped entity **type**
names into the plain-text Markdown export while
`markdown-export-parse.ts` read the literal text, so a custom type `Q&A`
round-tripped into `Q&amp;A` (and the reader's old `toLowerCase()` +
built-ins-only branch actually dropped custom types to `concept`
outright). Reference: plan 264 finding 17 ("Single-file Markdown export
grammar defined twice … writer HTML-escapes the type in plain-text Markdown
and the reader never unescapes").

## Evidence

- Writer (`src/components/studio/views/export-helpers.ts:80` pre-fix):
  `const safeType = escapeHtml(e.type)` then
  `**Type:** ${safeType.charAt(0).toUpperCase() + safeType.slice(1)}` — an
  HTML-ism in a Markdown sink, plus a case-mangling capitalization. Every
  other field (name, tags, description, content) was already written
  unescaped; only the type was escaped.
- Reader (`src/lib/import/markdown-export-parse.ts:124-127` pre-fix):
  `line.slice('**Type:**'.length).trim().toLowerCase()` followed by an
  `if (raw === 'note' || …)` — no unescaping, and any non-built-in value
  silently fell back to `concept`, so custom types never survived the round
  trip at all.
- Captured pre-fix output (fixture entities with types `Q&A`, `Q&amp;A`,
  `project`; each Type line ends with the writer's two-space hard break,
  elided here): `**Type:** Q&amp;A`, `**Type:** Q&amp;amp;A`,
  `**Type:** Project` — the literal-entity-text collision the issue
  calls out is visible in the second line (a blanket decoder would turn the
  old encoding of a type named `Q&amp;A` into `Q&A`).

## Fix

- **New shared grammar module** `src/lib/export/markdown-grammar.ts` — the
  single source of truth for the format, imported by both sides: the header,
  the `**Type:**`/`**Tags:**`/`**Source:**`/`**Created:**`/`**Updated:**`
  field markers, the `**Links:**`/`**Claims:**` section headings, the
  `_(no body content)_`/`_(none)_` placeholders, and the type-value codec
  (`formatMarkdownTypeValue` / `parseMarkdownTypeValue`). No magic strings
  remain in the writer/reader pair (`MARKDOWN_EXPORT_HEADER` is re-exported
  from the reader for compatibility).
- **Format version 2, stamped in the header block**: every export now carries
  an `Export format: 2` line (`markdownExportFormatLine()`), read back by
  `readMarkdownExportFormatVersion` from the header block only — the one
  writer-controlled region, so entity prose containing a lookalike line can
  never forge it (pinned by test). A stamped version other than 2 is
  **rejected** with a specific error (mirrors the JSON import's version
  check); no version line means legacy.
- **Type values are written verbatim** (no HTML escaping, no capitalization);
  `formatMarkdownTypeValue` only collapses line breaks to spaces so a value
  can never break the line-based grammar. The reader takes the trimmed
  remainder of the line. `Q&A` now round-trips exactly; the exported
  Markdown stays human-readable.
- **Legacy rule (unversioned files), precisely scoped**: decode exactly the
  five entities the old writer emitted (`&amp; &lt; &gt; &quot; &#39;`),
  exactly once, in the Type-value position only — a single-pass
  `String.replace` with a fixed alternation, so the legacy encoding of a type
  literally named `&amp;` (`&amp;amp;` in the file) decodes back to `&amp;`
  and never collapses to `&`, and `&amp;lt;` decodes to the literal text
  `&lt;`, never `<`. Legacy built-ins match case-insensitively (the old
  writer capitalized); current files match exactly, so a custom type may keep
  a case variant of a built-in name (`Project` stays `Project`). No blanket
  HTML decoding exists anywhere.
- **Validation boundary**: the resolved type must satisfy
  `StoredEntityTypeSchema` (non-blank, ≤ 64 chars, not the `all` sentinel —
  the schema is the single source of truth, and built-ins derive from
  `EntityTypeSchema.options`); anything else falls back to `concept` with a
  visible warning instead of storing an invalid type.
- **HTML export untouched**: `buildHtmlExport` keeps `escapeHtml` on type
  names (real HTML sink); a dedicated guard test pins it.

## Verification (LESSON-041 fail-first)

- Fail-first (grammar module present, writer/reader still unwired):
  `npx vitest run src/components/studio/views/export-markdown-roundtrip.test.ts src/components/studio/views/export-helpers.test.ts src/lib/export/markdown-grammar.test.ts`
  → **12 failed | 70 passed**; e.g. `AssertionError: expected … to contain
  '**Type:** Q&A'` (trailing hard-break spaces elided) while the writer
  emitted `**Type:** Q&amp;A`, and the legacy fixture decoded to `concept`
  instead of `Q&A`.
- Post-fix: same command → **82 passed (3 files)**.
- Mutation 1 — original defect re-injected (writer wraps the value in
  `escapeHtml` again): 8 failures (6 custom-type round-trips, the
  no-escaping assertion, the writer-verbatim guard); legacy + built-in tests
  correctly unaffected. Restored → green.
- Mutation 2 — legacy decode removed (`decoded = trimmed`): exactly the 3
  legacy-decode tests fail (2 grammar, 1 round-trip). Restored → green.
- Mutation 3 — blanket decode (decode current files too): exactly the 2
  literal-entity-text tests fail (`Q&amp;A` would collapse to `Q&A`).
  Restored → green.
- Mutation 4 — HTML sink stops escaping the type text node: exactly the new
  guard (`still escapes type names in the HTML export (#1398 guard)`) fails.
  Notably the pre-existing hostile-type test did **not** catch this mutation
  (its payload `concept" onload="alert(1)` lacks the closing quote, and the
  still-escaped `class` attribute satisfies its `toContain`) — the new guard
  closes that gap. Restored → green (all restorations verified byte-exact
  with `diff` against `/tmp` copies).
- Full gate: `pnpm run lint` clean; `pnpm run typecheck` clean;
  `pnpm run test` → 4180 passed | 4 skipped, exit 0 (first run had one
  load-induced timeout in the unrelated `use-auto-backup.test.tsx` timing
  test, which passes in isolation and on the full-suite rerun — pre-existing
  flake, recorded below); `node scripts/check-doc-consistency.mjs` passed;
  `./scripts/quality_gate.sh` green (pre-existing file-size warnings only,
  none in touched files).
- E2E spot check (export-adjacent): `npx playwright test
  e2e/markdown-import.spec.ts` → 8 passed. No e2e spec exercises the
  single-file Markdown export format (they use JSON fixtures or vault zips),
  so the round-trip matrix at unit level is the coverage for this change.

## Close criteria

- [x] Writer and reader share one grammar module; no format magic strings left in either (`grep -rn '\*\*Type:\*\*' src` shows only the grammar module and test fixtures).
- [x] `Q&A`, literal `&amp;`/`&lt;` text, angle brackets, quotes, Unicode, and multiline content round-trip (round-trip matrix + content test).
- [x] Old exports (pre-format-2 bytes, replicated byte-for-byte from the pre-fix writer and verified against it before the fix) import with types decoded once, other fields intact.
- [x] A stamped future format version is rejected; a version line inside entity prose is ignored.
- [x] HTML export still escapes type names (guard test, mutation-proven).
- [x] Full local gate green (lint, typecheck, test, docs:check, quality_gate).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Shared Markdown grammar + format version 2 + verbatim type values + scoped legacy decode, fail-first verified | Done | `markdown-grammar.ts` (167 LOC) shared by writer and reader; 82 tests green across the three touched files after 12 demonstrated pre-fix failures and 4 mutation rounds |
| 2 | Implementation PR | Open | Branch `fix/markdown-typenames-1398` (worktree `md-1398-typenames`), committed locally; the PR is opened by the parent session, which owns pushing and shipping |

## Follow-ups observed (not introduced here)

- `use-auto-backup.test.tsx` "writes nothing while hydration is pending…"
  timed out once under full-suite parallel load (5 s timeout) and passes in
  isolation and on rerun — a load-sensitive timing test worth a budget bump
  or fake-timer rework in a future sweep.
