# ADR 064: Sync scopes — isolating local and shared knowledge at the Y.Doc write boundary

**Status**: Proposed
**Date**: 2026-12-29
**Plan**: 290 (PRs 1–4)
**Related**: `packages/dks-core/src/sync-scope.ts`, `src/lib/sync/scope.ts`, `src/lib/sync/bridge.ts`, `src/lib/sync/bridge-scope-filter.ts`, `src/components/studio/views/sync-scope-panel.tsx`, `e2e/sync-scope-isolation.spec.ts`

## Context

Issue #1448 identified that sync rooms received the device's entire canonical
library. `mergeIntoYjs(entities, claims)` pushed all entities and claims into
the Y.Doc on join and re-sync, and `startBidirectionalSync()` subscribed to all
canonical changes. A user could not isolate private material from a guest,
partner, or unrelated collaboration room.

The core tension: scope must be enforced at a boundary that cannot be bypassed
by UI state, but the default must not break existing sync rooms (backward
compatibility).

## Decision

### 1. Scope model in dks-core (PR 1)

`SyncScope` defines three modes:

| Mode | Behavior |
|------|----------|
| `local-only` | Nothing enters the Y.Doc. Sync is effectively disabled. |
| `selected` | Only explicitly chosen entity IDs (+ BFS link-target closure for coherence) enter the Y.Doc. Claims are included when their parent entity is in scope. |
| `all` | Legacy whole-corpus mode. No filtering. **Default** for backward compatibility. |

Pure functions: `computeScopeClosure` (BFS through link targets, handles cycles
and dangling links), `filterEntitiesByScope`, `filterClaimsByScope`,
`countScopeEntities`. In `all` mode, filter functions return everything
unconditionally.

### 2. Enforcement at the Y.Doc write boundary (PR 2)

Scope is enforced in `bridge.ts` at the point where entities/claims are written
to the Y.Doc — not in the UI. Two integration points:

- `startBidirectionalSync()`: the store subscription filters `state.entities`
  and `state.claims` through `computeScopeDelta()` before `setVersionedRecord`.
  Entities that left scope are tombstoned so peers drop them.
- `mergeIntoYjs()`: input is filtered through `filterEntitiesForSync()` /
  `filterClaimsForSync()` before merging.

`computeScopeDelta()` returns a `filterActive` flag. When `false` (`all` mode),
the write helpers skip filtering entirely — preserving legacy behavior.

Write helpers are extracted to `bridge-scope-filter.ts` to keep `bridge.ts`
under the 500 LOC limit.

### 3. User-facing scope selection (PR 3)

`SyncScopePanel` provides:
- Three mode radio cards (Local only / Selected / Everything)
- Entity picker (checkbox list) for `selected` mode
- Included/total count badge
- Room-active lock: scope changes disabled while a room is active

The panel is a control surface, not the security boundary. The boundary is the
bridge write path.

### 4. Default is `all` (legacy mode)

`DEFAULT_SYNC_SCOPE.mode = 'all'`. This is a deliberate backward-compatibility
choice: existing sync rooms continue to work unchanged. Users opt into
`local-only` or `selected` for stricter isolation. The UI clearly labels each
mode so `all` is never silently presented as selective sync.

## Consequences

### Positive
- Private entities can be excluded from sync rooms at the write boundary.
- Existing sync rooms are unaffected (default `all` mode).
- Scope closure through link targets keeps shared subgraphs coherent.
- Scope changes while a room is active are prevented (UI lock).

### Negative
- Scope changes do not trigger re-evaluation of already-synced entities. The
  store subscription fires on entities/claims changes, not scope changes.
  Switching from `all` to `local-only` mid-session does not tombstone
  previously shared entities until the next entity/claim change. A future PR
  may add a scope-change listener.
- `selected` mode scope is session-state only (not persisted). Persistence
  requires schema migration (future work).
- Link-target closure means selecting entity A also shares entities linked
  from A. Users must understand this transitive sharing.

### Neutral
- The `Map`-based lookup pattern (vs `Record`) is used throughout to avoid
  Codacy's Generic Object Injection Sink rule.
- Arrow function shorthands returning void require braces per
  `ESLint8_@typescript-eslint_no-confusing-void-expression`.

## Alternatives Considered

### UI-only filtering (rejected)
Filtering only in the UI would allow bypassing scope via devtools or bugs.
The write boundary is the only trustworthy enforcement point.

### Default `local-only` (rejected)
Fail-closed default would break every existing sync room. Backward
compatibility requires `all` as the default, with clear UI labeling.

### Per-(workspace, room) Y.Doc binding (deferred)
Binding Y.Doc identity to a `(workspaceId, roomId)` tuple would provide
stronger isolation but requires significant `doc.ts` refactoring. Deferred to
a future plan.
