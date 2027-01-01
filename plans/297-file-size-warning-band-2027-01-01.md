# Plan 297 — Ten sources sit inside the file-size warning band (2027-01-01)

**Status**: Open — filed from the #1493 session gate output
**Related**: `scripts/check-file-size.mjs` (warn at 450 LOC, hard limit 500 per `AGENTS.md`)

## Problem

`./scripts/quality_gate.sh` prints ten `warn:` lines on a clean tree. None of
them is a new defect from any one PR — they are the accumulated drift of a
warning band most files have crept into — but the repository rule is that a
warning in gate output is a defect: fix it, or record it. Recording it here, with
the extraction seam named per file, so the next change that touches one of them
splits it instead of pushing it over 500.

| File | Lines | Nearest extraction seam |
| --- | ---: | --- |
| `src/lib/studio/cross-tab.ts` | 499 | **One line from the hard limit.** Split channel transport (BroadcastChannel wiring, leader election) from message payload validation; the payload types are the natural module boundary and the coordination tests can drive either half. |
| `src/lib/sync/bridge.ts` | 492 | Scope resolution/predicates vs the Y.Doc subscription plumbing — the predicates are already pure and unit-tested. |
| `src/components/studio/views/editor-claims-panel.tsx` | 492 | Claim list rendering vs the claim edit/evidence sub-forms (the sub-forms already own their state). |
| `src/components/studio/views/use-ai-harness-chat.ts` | 491 | Transport/streaming hook vs message-shaping helpers. |
| `src/components/studio/views/graph-view.tsx` | 489 | Layout/geometry imports are already delegated to `src/lib/graph`; the remainder is mostly panels — route the inspector into its own component. |
| `src/components/studio/views/library-entities.tsx` | 487 | Row rendering vs bulk-action toolbar. |
| `src/components/studio/views/sync-helpers.tsx` | 482 | Presentational helpers per panel; the file name says "helpers" but it owns components. |
| `src/lib/ai/providers.ts` | 465 | Provider registry vs per-provider adapters (the adapter modules already exist; the registry still holds their shared request shaping). |
| `src/lib/studio/at-rest-workspace.ts` | 458 | Lock/unlock state machine vs the storage-side crypto helpers. |
| `src/lib/editor/mention.ts` | 457 | Trigger detection vs suggestion ranking. |

## Non-goals

- No behaviour change. Each split is a pure move with the existing tests as the
  guard, and each must be a separate PR so a regression is attributable.
- No raising of `WARN_LOC` or the 500-line limit to make the output quiet.

## Acceptance criteria

- [ ] A clean tree prints no `warn:` line from `scripts/check-file-size.mjs`.
- [ ] Every extracted module keeps its tests (no test file split required solely
      by the move; existing suites must still cover the moved logic).
- [ ] `src/lib/studio/cross-tab.ts` is split first: it is the only file within
      one line of the enforced hard limit, so its next edit fails the gate.

## Why now

The gate output is the input a human uses to decide whether a tree is clean. Ten
permanent warnings train the reader to skip the section, which is how the
eleventh — a real regression — gets ignored.
