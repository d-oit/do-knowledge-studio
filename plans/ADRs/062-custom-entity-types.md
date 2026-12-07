# ADR 062: user-defined entity types, stored as constrained definitions

**Status**: Accepted
**Date**: 2026-12-07
**Plan**: 242 (Wave 3, slice 1)
**Related**: `src/lib/studio/custom-types.ts`, `slices/custom-types-slice.ts`, `entity-types.ts`, `schema.ts`

## Context

The store has always accepted any non-blank string as an entity type on disk
(`CustomEntityTypeSchema`), and `registerEntityType` exposes a runtime plugin
registry, but nothing persisted a definition. A library therefore could not name
its own material: sources, decisions, and sprints all collapsed into one of four
built-ins or fell back to a neutral badge whose label was the raw id.

Wave 3 of Plan 242 calls for structured research. Properties and saved views are
the larger half of that; types are the prerequisite, because a property table has
nothing to group by without them.

## Decision

1. **A custom type is data, not code.** The persisted record is
   `{ id, label, tone }`, where `tone` is an enum of `saffron | sky | clay |
   sage`. Persisted input can never carry Tailwind classes, CSS, icons, or
   markup; the mapping to `bg-*/text-*/dot-*` classes lives in code. A stored
   definition is therefore incapable of injecting styling the theme does not
   define.
2. **Ids are derived, unique, and permanent.** `customTypeId(label)` produces a
   lowercase dashed id; collisions get a numeric suffix (`decision-2`). Built-in
   ids are reserved. Entities keep the id forever, so renaming a definition
   changes the label only.
3. **The envelope carries the list.** `customEntityTypes` is an optional,
   defaulted array in `PersistedEnvelopeSchema`, capped at 12 entries. Absent in
   older envelopes, which hydrate to `[]`. No schema-version bump: the addition
   is additive and every older build already accepts custom type strings on
   entities.
4. **Hydration reconciles the registry.** `syncCustomEntityTypes` registers the
   persisted definitions and unregisters ids that are no longer stored, leaving
   plugin registrations untouched. It runs after rehydrate and after every
   add/remove, so badges, the editor picker, and filters agree at all times.
5. **Removal is refused while in use.** Deleting a definition still referenced
   by an entity would relabel that entity to a neutral badge — indistinguishable
   from data loss. The store returns `false` and the Settings panel explains why.

## Consequences

- The `Person`/`Note`/`Concept`/`Project` union stays authoritative for
  exhaustive switches; a custom id is an opaque string everywhere else.
- `.dksb` backups do not yet carry `customEntityTypes`. Restoring a backup that
  used custom types keeps every entity and its type id, but the label falls back
  to the raw id until the definition is recreated. Backup carriage is the next
  slice; until then this is a documented fidelity gap, not silent loss.
- Per-type properties, table/calendar views, and per-type templates remain
  future slices. They build on this record shape without changing it.
- The type list is corpus data, so an at-rest-encrypted workspace encrypts it
  with the envelope automatically.

## Rejected alternatives

- **Free-form Tailwind classes or colours in the stored record** would let a
  crafted envelope style the UI arbitrarily and would drift from the theme.
- **A plugin-only registry (status quo)** loses every definition on reload.
- **A separate IndexedDB store** splits the corpus from its schema; the envelope
  already carries comparable lists (`graphViews`, `proposals`).
