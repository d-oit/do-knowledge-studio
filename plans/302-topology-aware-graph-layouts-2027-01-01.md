# Plan 302: Topology-aware graph layouts with bounded incremental solving

**Date:** 2027-01-01
**Status:** Landed (unit/integration); browser benchmark and E2E deferred
**Origin:** Issue #1450 — "make graph layouts topology-aware with bounded incremental solving"
**Branch:** `feat/topology-layouts-1450`

## Problem

The graph toolbar advertised "Radial", "Force" and "Hierarchical", but only the
names were real:

- `layoutNodes` in `src/lib/studio/graph-layout.ts` placed hierarchical nodes on a
  `ceil(sqrt(n))` index grid — `links`, depth and direction were never read.
- `force` returned the procedural placement unchanged: there was no relaxation,
  no topology influence, and no state to say whether anything had run.
- `circular` was a fixed radius-200 ring with no relation to depth or to
  disconnected groups.

Two graphs with different topology therefore produced the same picture, and a
large corpus had no way to say "the honest fallback is showing".

## Decisions

1. **Semantics live in `dks-core`.** `packages/dks-core/src/graph-layout.ts` owns
   normalization, hierarchy levels and the versioned signature;
   `graph-layout-coordinates.ts` owns the three coordinate producers. Both are
   pure, deterministic and framework-free. The studio keeps one adapter
   (`src/lib/studio/graph-layout-modes.ts`) — no parallel implementation.
2. **Determinism is by construction, not by luck.** Ids compare with code units
   (`<`/`>`), never `localeCompare` (ICU/locale dependent); every list is sorted
   before use; force displacements are accumulated and applied per iteration
   (Jacobi), so traversal order cannot change a coordinate.
3. **Direction is real.** `children-below` grows rows downward from the roots,
   `children-above` mirrors them. Horizontal assignment is identical, so the
   reversal is a change of reading direction, not a renamed grid.
4. **Structural facts are reported, not hidden.** Cycles, multiple parents,
   disconnected components, duplicate nodes/links, self-links and unknown link
   endpoints become `LayoutWarning`s. A cycle is broken at its smallest id and
   stacks below that break; a multiple-parent node sits below **all** its parents.
5. **The grid keeps a job, under its own name.** `gridFallbackLayout` is the old
   index grid, used only when a corpus is past the structural limit. Force past
   its own, lower, measured limit keeps the caller's placement coordinates —
   which is what the canvas already showed — rather than silently becoming a
   grid. Both report `mode: 'fallback'`.
6. **Authored coordinates win.** `pinnedIds` keeps a node exactly where its
   author put it (the seed graph's authored nodes are pinned in `force` mode) and
   suppress re-basing, because re-basing would move the very coordinates the
   caller said must not move.
7. **Solving is bounded and cancellable.** `createLayoutSolver` exposes
   `running`/`completed`/`fallback`, advances 12 iterations per `step()`, clamps
   the request to `FORCE_LAYOUT_MAX_ITERATIONS` (120), and no-ops after
   `cancel()`. Force state is only the coordinates, so slicing is exact — 12 + 12
   iterations land where one 24-iteration run does (tested).
8. **Stale work cannot overwrite newer positions.** The hook keys its commit by a
   content signature (`layoutSignature`: version + kind + direction + sorted
   nodes + sorted links). `visibleLayoutState` refuses any commit whose key is not
   the current one, so a superseded relaxation is never read even for one render.
9. **Persistence is untouched.** Layout state, direction and solver status are
   view state (like the filter and verified-only toggle): nothing new is written
   to IndexedDB or localStorage, so at-rest encryption, sharing and position
   signatures see exactly what they saw before.

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| W1 | Core topology semantics (`normalizeTopology`, `computeHierarchyLevels`, `layoutSignature`) | Done | 378 LOC module; warnings for duplicates/self/unknown/disconnected/multi-parent/cycle |
| W2 | Core coordinates (`hierarchicalLayout`, `radialLayout`, `forceLayout`) | Done | 345 LOC module; radial rings per level with a sector per disconnected group; force is a bounded relaxation |
| W3 | Studio adapter + honest fallback + authored pins | Done | `graph-layout-modes.ts`; `canvasForLayout` uses the same edges and pins the view renders |
| W4 | Bounded cancellable solver | Done | `graph-layout-solver.ts`; explicit status, progress, clamp, cancel |
| W5 | Hook with signature guard | Done | `use-graph-layout.ts`; `visibleLayoutState` selector for the staleness rule |
| W6 | Wire the view | Done | `useGraphLayout` replaces the old `layoutNodes` memo; hierarchy direction toggle; `GraphCanvasStatus` announces running/fallback/warnings in text |
| W7 | Browser benchmark at an agreed corpus size | **Open** | Not run in this change; see follow-up F1 |
| W8 | E2E coverage of hierarchy perception, focus and hidden nodes | **Open** | Not run in this change; see follow-up F2 |

## Measurements (development machine, this branch)

Method: `node` importing the built `dks-core` dist, a square-ish corpus at
140 px spacing with a chain of links, one warm-up run, then timed.

| Corpus | Iterations | Wall time |
| --- | --- | --- |
| 300 nodes | 12 (one frame step) | ~21 ms |
| 600 nodes | 12 (one frame step) | ~38 ms |
| 1200 nodes | 12 (one frame step) | ~132 ms (measured before the pair-relaxation fix; above the force limit either way) |
| ≤150 nodes | 120 (one full solve) | ~35–70 ms |

These are **this machine's** numbers for a software JS run, not CI floors and not
an FPS claim. They set `FORCE_LAYOUT_NODE_LIMIT = 600` (largest corpus one
frame-sized slice carries: ~38 ms) and `SYNC_LAYOUT_NODE_LIMIT = 150` (largest
corpus solved in one ~70 ms pass). Hierarchy and radial are linear and stay available to
`STRUCTURAL_LAYOUT_NODE_LIMIT = 1200`.

## Fail-first evidence

Every new behaviour was seen failing for the right reason before it was trusted.
Defects with a `DEFECT INJECTED` marker were applied to the implementation, the
test watched fail, and the file restored (LESSON-041).

| Behaviour | Injected defect | Observed failure |
| --- | --- | --- |
| Hierarchy depth | child took its parent's level | 5 failures, e.g. `expected { a: 0, b: 0, c: 0 } to deeply equal { a: 0, b: 1, c: 2 }` |
| Insertion-order independence | `uniqueSorted` kept caller order | 4 failures, e.g. `expected [ 'b', 'a' ] to deeply equal [ 'a', 'b' ]`; cycle `expected { c: 0, b: 2, a: 1 } to deeply equal { a: 0, b: 1, c: 2 }` |
| Authored pins | force ignored `pinnedIds` | `expected { id: 'a', x: 397.42… } to deeply equal { id: 'a', x: 37, y: 41 }` |
| Cycle reporting | cycle swallowed silently | `expected [] to deeply equal [ { code: 'cycle', … } ]` |
| Layout modes read topology (studio) | every mode fell back to the pre-fix index grid | 6 failures, e.g. `expected 100 to be less than 100` (same row), `expected 180 to be less than 180` |
| Layouts read links at all | topology built from no links | 5 failures, e.g. `expected 600 to be less than 600`; signature `…|a,b,c|` equal for different graphs |
| Solver slicing | each step restarted from the original snapshot | `expected 290.23… to be close to 286.84…` (24-iteration equivalence) |
| Solver cancellation | `cancel()` no longer stopped `step()` | `expected [ …(6) ] to deeply equal [ …(6) ]` |
| Solver budget | budget not clamped to the named maximum | `expected 126 to be 120`, `expected 1000 to be 120` |
| Stale commits | selector applied commits from any key | `expected { nodes: [ { id: 'a' … } ] } to be { nodes: [ { id: 'b' … } ] }` |
| Visible solver state | running/fallback branches removed from the status line | running-progress and fallback assertions failed |

A first draft of the hook test *passed* with the stale-commit defect injected —
`cancelAnimationFrame` alone stopped the stale frame — so the staleness rule was
extracted into `visibleLayoutState` and tested directly rather than left as an
assertion that could not fail (LESSON-046).

## Acceptance criteria

| Criterion | Status | How it is known |
| --- | --- | --- |
| Hierarchical three-level fixture at increasing structural levels; direction maps to parent→child flows and reversing is meaningful | **Met** | `computeHierarchyLevels` / `hierarchicalLayout` / `applyGraphLayout` tests; direction test asserts reversed vertical order with identical horizontal assignment; toolbar toggle test |
| Isomorphic graphs with different insertion order give equivalent assignments; cycles/disconnected/multi-parent deterministic with explanatory fallback | **Met** | Core + adapter tests (points and signature equality under reversed insertion order); warning assertions per fact |
| Force responds to topology with bounded computation and explicit running/completed/fallback state; nothing unbounded keeps running after switching views | **Met** | Force response test; solver status/progress/clamp/cancel tests; hook progress test; `GraphCanvasStatus` test |
| Incremental updates cannot overwrite the user's canonical position from stale data; editing/undo/resize/focus stay local-first and offline | **Partial** | Stale commits are rejected (`visibleLayoutState` + signature-keyed effect) and authored pins are honoured (tests). There is no node *position editing* feature in this app today, so "editing/undo of positions" had nothing to exercise; no storage, network or crypto path was touched |
| Measurable browser benchmark at an agreed realistic size, in addition to the 40-unit test | **Not met** | Only the node-level measurement table above exists. The existing `e2e/graph-frame-timeline.spec.ts` harness was not extended or run |
| Large culled graphs let keyboard/screen-reader users discover hidden relationships without a mouse tooltip | **Partial** | The status line now says, in text, what the solve did and how many nodes are culled; roving-tabindex arrow navigation is unchanged. A *new* hidden-neighbour affordance (an accessible list/roving control for culled neighbours) was **not** built |
| At-rest encryption, optional sharing, deterministic signatures respected; no backend, no plaintext metadata in localStorage | **Met by construction** | No change to storage, crypto, sharing or the snapshot schema; layout state is session view state only. Nothing was measured because nothing new is persisted |
| Unit tests for topology semantics, roots/cycles/duplicates/determinism and solver cancellation; integration tests for pins/incremental races; browser tests for perception | **Partial** | 21 core unit tests, 9 adapter tests, 11 solver tests, 6 hook tests, 6 status tests, 3 toolbar tests. Pins and the incremental race are covered at the hook level; browser tests are **not** added |

## Follow-ups (filed here, not fixed)

- **F1 — Browser benchmark.** Extend `e2e/helpers/graph-perf.ts` to sample
  interaction while a force relaxation fills (the issue's "interaction while
  filling"), record baseline/final numbers at an agreed size in
  `plans/perf-baselines.md`, and state the size as the measured reality.
- **F2 — E2E perception.** Browser coverage for hierarchy perception, focus, and
  hidden nodes across saved layouts. Unit tests prove the functions, not the app
  (AGENTS.md).
- **F3 — Hidden-neighbour affordance.** A keyboard/screen-reader path to nodes
  outside the viewBox (a roving list of culled neighbours with their relations)
  rather than relying on geometry plus a status count.
- **F4 — Layout undo.** Positions are proposals, not edits; undo for a layout
  change is not implemented because there is no authored-position store to undo
  into. If pinned positions become editable, the pin set must join the history.
- **F5 — `plans/INDEX.md` row.** Not edited by this branch (parallel sessions own
  the file); the row to add is in the handover note of the pull request.

## Files

| File | Change |
| --- | --- |
| `packages/dks-core/src/graph-layout.ts` | New: normalization, hierarchy levels, signature, warnings, shared constants |
| `packages/dks-core/src/graph-layout-coordinates.ts` | New: hierarchical, radial and bounded force coordinates |
| `packages/dks-core/src/graph-layout.test.ts` | New: 21 tests (roots, multi-parent, cycle, disconnected, duplicates, unknown links, isomorphism, direction, force, signature) |
| `packages/dks-core/src/index.ts`, `packages/dks-core/package.json` | Export the two new subpaths |
| `src/lib/studio/graph-layout-modes.ts` | New adapter: mode → core layout, authored pins, honest fallback |
| `src/lib/studio/graph-layout-modes.test.ts` | New: 9 tests |
| `src/lib/studio/graph-layout-solver.ts` | New: bounded, cancellable solver with status/progress |
| `src/lib/studio/graph-layout-solver.test.ts` | New: 11 tests (slicing, clamp, cancel, pins, fallback, signature) |
| `src/lib/studio/use-graph-layout.ts` | New hook + `visibleLayoutState` staleness rule |
| `src/lib/studio/use-graph-layout.test.tsx` | New: 6 tests |
| `src/lib/studio/graph-layout.ts` | Replaced the index-grid `layoutNodes` with a re-export of the adapter; `canvasForLayout` passes links and authored pins; added `authoredPinIds` / `layoutEdgesOf` |
| `src/lib/studio/graph-index.ts` | Moved `dedupeEdgesById` here (graph-view was at the 500-LOC limit) |
| `src/lib/i18n/messages/graph.ts` | Direction labels/help, relaxing/fallback/warning notices |
| `src/components/studio/views/graph-view.tsx` | Uses `useGraphLayout`, adds the direction state, replaces the inline banner with `GraphCanvasStatus`; 488 → 484 lines, so the pre-existing soft warn (>450) is unchanged in kind |
| `src/components/studio/views/graph-toolbar.tsx` | Direction toggle, shown only for the hierarchy |
| `src/components/studio/views/graph-canvas-overlays.tsx` | `GraphCanvasStatus` (role=status, text-only) |
| `src/components/studio/views/graph-canvas-status.test.tsx` | New: 7 tests |
| `src/components/studio/views/graph-toolbar.test.tsx`, `graph-view.test.tsx`, `graph-view-coverage.test.tsx` | Direction props + `ArrowDownUp` in the icon mocks; new direction tests |
