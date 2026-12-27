# Plan 286 — Mobile graph/mind-map inspector (#1460)

Status: **Done** — implementation complete, all 4536 tests pass, pending PR

## Problem

The graph/mind-map inspector (`right-panel.tsx`) is hidden below the `wide`
breakpoint (`hidden … wide:flex`). On phones, tablets, and narrow desktop
windows, selecting a graph node only highlights it — the user cannot see
connections, backlinks, related entities, unlinked mentions, or perform
Edit/Delete. The mobile navigation drawer does not provide these inspection
workflows.

## Fix

1. **Extract `InspectorContent`** from `right-panel.tsx` into a new
   `inspector-content.tsx`. This is the pure presentation + callbacks: entity
   details, connections, backlinks, related suggestions, unlinked mentions,
   and Edit/Delete actions. Shared helpers (`dedupeLinks`,
   `buildBacklinkIndex`, `EntityRow`, `ConnectionList`, `BacklinkList`,
   `formatUpdatedDate`) move with it. `right-panel.tsx` drops from 459 to
   ~200 lines.

2. **New `mobile-inspector-sheet.tsx`**: self-contained component that reads
   `selectedEntityId` from the store, renders a floating "Inspect" button
   (visible only below `wide`, only when an entity is selected), and opens an
   `Overlay` with `variant="sheet-bottom"` containing `InspectorContent`.
   The Overlay primitive provides focus trap, scroll lock, Escape handling,
   and focus restoration.

3. **Wire into graph-view and mindmap-view**: one import + one JSX line each.

## Design decisions

- **Floating action button** (not toolbar): the issue allows "toolbar or
  selection affordance". A floating button below `wide` avoids modifying the
  already-crowded graph toolbar and is thumb-reachable on phones.
- **Explicit trigger** (not auto-open on select): preserves pan/zoom
  gestures; the user explicitly requests inspection. Auto-open on coarse
  pointers is a possible future enhancement.
- **Same `InspectorContent`** for desktop sidebar and mobile sheet: no forked
  deletion/link/suggestion logic. Both render against the same canonical
  entity ID from the store.
- **Overlay `sheet-bottom` variant**: existing accessible primitive with
  focus trap, scroll lock, Escape, focus restoration (ADR 014).

## Files

| File | Change |
|------|--------|
| `src/components/studio/inspector-content.tsx` | NEW — extracted inspector body + helpers |
| `src/components/studio/mobile-inspector-sheet.tsx` | NEW — floating trigger + bottom sheet |
| `src/components/studio/right-panel.tsx` | Use `InspectorContent`; 459→~200 lines |
| `src/components/studio/views/graph-view.tsx` | Render `MobileInspectorSheet` |
| `src/components/studio/views/mindmap-view.tsx` | Render `MobileInspectorSheet` |
| `src/lib/i18n/messages/graph.ts` | New `graph.inspector.inspectAction` key |
