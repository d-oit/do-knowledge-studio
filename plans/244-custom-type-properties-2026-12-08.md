# Plan 244 — Custom type properties, Slice 2 (2026-12-08)

- **Status:** Implemented 2026-12-08
- **Goal:** Per-type structured fields with values on entities, plus `.dksb` carriage for custom types (closes ADR 062 fidelity gap).
- **Related:** Plan 242 Wave 3, ADR 062.

## Waves

| Wave | Goal | Exit criterion |
| --- | --- | --- |
| 1 | Data layer: `CustomTypeField {id,label,kind}`, `CustomTypeDef.fields`, `Entity.properties`, store add/remove field actions, sanitization, no schema-version bump | Unit tests: field validation, entity properties round-trip, hydration of old envelopes (no fields/properties) defaults to `[]`/`{}` |
| 2 | Backup carriage: `customEntityTypes` in `data/canvas.json`, restore-tolerant, entity properties travel via entities payload | Backup build/verify round-trip test with custom types + properties |
| 3 | UI: Settings field editor + editor values section without growing `editor-view.tsx` past 500 LOC | Browser/manual: define field, set value, reload persists, merge keeps properties |

## Constraints

- Local-first only; envelope additive (`fields?` default `[]`, `properties?` default `{}`).
- No magic numbers; named constants.
- At-rest encryption covers new fields automatically (part of envelope).
- `editor-view.tsx` stays ≤500 LOC: extend `EditorAdvancedFields`, free lines by extraction if needed.

## Verification (2026-12-08)

- `pnpm run typecheck`, `pnpm run lint`, `node scripts/check-file-size.mjs` pass; `editor-view.tsx` 499 → 401 LOC (save orchestration extracted to `use-editor-commit.ts`).
- App suite: 304 files / 3,846 tests pass; workspace suites 113 + 200 + 22 pass; `pnpm run build` clean.
- LESSON-041: every new assertion was seen failing first — field sanitizer dropped whole types (fixed with pre-sanitize), archive/hydration/sync fixtures missed the new defaults (updated), `mergeSingleEntity`/`entityToYMap` silently dropped `properties` (fixed with per-key LWW merge + Yjs carriage), `EntityPropertiesFields` crashed on partial store mocks (null-safe + covered by existing editor-view-coverage test).
- Data-loss class closed: a new Entity field must ride Yjs (`entityToYMap`/`ymapToEntity`), sync merge (`mergeSingleEntity`), file-bundle merge, backup canvas, cross-tab merge, and every fixture that round-trips through EntitySchema — not just the Zod schema. `dks-core` backup passes entities opaquely, so CLI verify is unaffected.

## Follow-ups (closed 2026-12-09 — "do remaining")

- ~~Per-type table/calendar views and per-type templates (Plan 242 Wave 3 remainder).~~
  - **Views:** the library type filter is dynamic (`listTypeFilterOptions` in `entity-types.ts`: All + 4 built-ins + custom defs in order); the timeline carries the same shared filter via `TypeFilterButtons` (one persisted `typeFilter` across both views, claims following their owning entity). When the filter is a fielded custom type, the library list view renders `EntityPropertyTable` — one column per field with per-entity values (`—` glyph for empty) — reusing the generic table's virtualization/date/name-cell plumbing via new exports in `library-entities.tsx`. Grid mode unchanged; field-less custom types fall back to the generic table.
  - **Templates:** `buildCustomTypeTemplate(def)` scaffolds a `## <field>` section per field; `EditorTemplatePicker` takes the draft type and leads with the scaffold when the draft's custom type has fields. Empty-draft fill keeps the never-overwrite contract.
  - Line discipline: the shared filter group extracted to `type-filter-buttons.tsx` to keep `library-view.tsx` under the 500-LOC gate (483 after extraction; `timeline-view.tsx` also slimmed).
- ~~`corpusSignature` ignores type/property edits~~ — done 2026-12-08 (see above).
- ~~`AutoBackupReminder` TypeError on partial store shapes~~ — done 2026-12-08 (see above).
- ~~`dks-core` backup ignores unknown canvas keys: custom types carriage is PWA-only~~ — narrowed 2026-12-09: `dks-core` `verifyBackupArchive` now structurally validates `canvas.customEntityTypes` (tone/kind enums, duplicate ids → `references`) and reports `customEntityTypeCount`; `dks backup verify` renders `customTypes=N` and the CLI summary type carries the count. CLI still never restores type definitions (verify-only surface), but a PWA archive with tampered type definitions now fails verification instead of passing silently.
