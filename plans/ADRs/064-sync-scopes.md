# ADR 064: Sync scopes — application-layer isolation at the Y.Doc boundary

**Status**: Accepted
**Date**: 2026-12-29
**Updated**: 2026-12-30
**Plan**: 290 (PRs 1–4 and follow-up PR #1509)
**Related**: `packages/dks-core/src/sync-scope.ts`, `src/lib/sync/scope.ts`,
`src/lib/sync/bridge.ts`, `src/lib/sync/bridge-scope-filter.ts`,
`src/lib/sync/sync-records.ts`, `src/lib/sync/tombstones.ts`,
`src/lib/sync/causality.ts`, `src/lib/sync/device-identity.ts`,
`src/lib/sync/doc.ts`, `src/components/studio/app-shell.tsx`,
`src/components/studio/views/sync-scope-panel.tsx`,
`e2e/sync-scope-isolation.spec.ts`

## Context

Issue #1448 identified that sync rooms received the device's entire canonical
library. `mergeIntoYjs(entities, claims)` pushed all entities and claims into
the Y.Doc on join and re-sync, and `startBidirectionalSync()` subscribed to all
canonical changes. A user could not isolate private material from a guest,
partner, or unrelated collaboration room.

The first write-filter implementation had a second, independently reproduced
bypass: the global bridge could populate a Y.Doc under default `all` mode before
the user narrowed scope. Filtering only new input did not hide records already in
that document. Room changes also retained the document and persistence, while
room-scoped tombstones did not necessarily match the new room ID.

The core tension is to enforce scope below the UI without deleting the local
canonical corpus, censoring another device's records, or breaking legacy sync.
Byte-level isolation requires a larger document/persistence redesign and is
explicitly not claimed by this ADR's implemented boundary.

## Decision

### 1. Scope model in dks-core (PR 1)

`SyncScope` defines three modes:

| Mode | Behavior |
| --- | --- |
| `local-only` | Nothing enters room-visible Y.Doc reads. Sync transport can still prove inbound connectivity. |
| `selected` | Only explicitly chosen entity IDs (+ BFS link-target closure for coherence) enter room-visible reads. Claims are included when their parent entity is in scope. |
| `all` | Legacy whole-corpus mode. No restrictive filtering. **Default** for backward compatibility. |

Pure functions: `computeScopeClosure` (BFS through link targets, handles cycles
and dangling links), `filterEntitiesByScope`, `filterClaimsByScope`, and
`countScopeEntities`. In `all` mode, filter functions return everything
unconditionally.

The Studio store field is **`syncScope`**, and the implemented scope is
session-only. `activeSyncScope` and persisted scope manifests are not implemented.

### 2. Enforcement at the application-layer Y.Doc boundary (PR 2 + follow-up)

Scope is enforced below the UI at the Y.Doc write/read and canonical-merge paths.
The integration points are:

- `startBidirectionalSync()` filters store changes through
  `computeScopeDelta()` before `setVersionedRecord()` and responds to explicit
  scope changes as well as entity/claim changes.
- `mergeIntoYjs()` calls `reconcileDocToScope()` before reading the document, so
  records written under an earlier scope cannot bypass the active scope.
- `sync-records.ts` owns Y.Doc CRUD/reads and reconciliation. Reconciliation runs
  on scope changes, relevant entity-membership changes, `mergeIntoYjs()`, and the
  room-join hook after the new room ID is set but before `WebrtcProvider`
  construction. It does not run on every inbound update.
- Inbound canonical intake uses `getYjsEntities()` / `getYjsClaims()` and the
  remote-loop `isTombstoned` check. Inbound updates never create scope
  tombstones.
- Filtered write-back excludes conflicted IDs union scope-hidden IDs, preventing
  a merge from resurrecting a hidden record.

`computeScopeDelta()` returns a `filterActive` flag. When `false` (`all` mode),
legacy write helpers preserve whole-corpus behavior. Write helpers remain in
`bridge-scope-filter.ts`; raw record access and reconciliation live in
`sync-records.ts` to keep modules composable and below the file-size limit.

### 3. Scope-purpose tombstones preserve canonical data

Tombstones have optional `purpose: 'delete' | 'scope'`; an absent purpose remains
a legacy canonical delete. Keys distinguish the purpose:

- Canonical delete: `JSON.stringify([roomId, kind, id])`
- Scope hide: `JSON.stringify([roomId, kind, id, 'scope'])`
- Legacy delete lookup: `JSON.stringify([roomId, id])`

Active rooms use direct key lookups. Only restoration without a room identity
scans validated payloads across known rooms. `getTombstoneClock()` observes all
active tombstones so a later in-scope write causally observes an earlier hide.

`isCanonicallyDeleted()` ignores scope-only hides.
`getCanonicalDeleteTombstone()` excludes scope hides from `__delete` conflict
resolution. `commitMergedState()` unions validated remote state through
`applyRemoteUpdate()` rather than replacing unrelated local records. Selecting a
smaller outbound scope therefore must not delete the user's local canonical
copy.

Out-of-scope raw payloads are hidden from room reads, **not physically erased**
from the legacy shared map.

### 4. Remote ownership and durable device identity

`causality.ts` adds additive `__syncOrigin` metadata. New writes stamp
`getDeviceId()`; existing raw origin is preserved through merges and scope
widening. `originFromRecord()` reads only this explicit field; it does not infer
ownership from a single vector clock.

Both scope-hide paths skip a known origin different from the current device:
local reconciliation must not censor another device's room records. Null legacy
origins remain fail-closed. This origin is an ownership hint, not peer
authentication.

`device-identity.ts` mirrors the device ID in the existing `dks-sync` IndexedDB
`custom` store under `deviceId`; localStorage key `dks-device-id` is only a cache.
A durable ID wins over a conflicting cache, and a missing mirror is repaired.
This prevents clearing localStorage from making old local records appear remote
and bypass later scope reconciliation.

Identity recovery is awaited before replica creation/rehydration, AppShell bridge
startup, and SyncView join. IndexedDB-unavailable legacy fallback remains.
Storage errors reject and reset the recovery promise so a later attempt can retry;
a new identity is not accepted after a durable-storage failure. Only a fresh
successful recovery notifies subscribers, allowing AppShell to re-arm one bridge
after a transient failure. Successful replica purge invalidates the recovery
promise while preserving the current ID, forcing re-mirroring before the next
rehydration. Failed purge does not invalidate a consistent recovery cache.

### 5. User-facing scope selection (PR 3)

`SyncScopePanel` provides:

- Three mode radio cards (Local only / Selected / Everything)
- Entity picker (checkbox list) for `selected` mode
- Included/total count badge
- Room-active lock: scope changes disabled while a room is active

The panel is a control surface, not the security boundary.

### 6. Default is `all` (legacy mode)

`DEFAULT_SYNC_SCOPE.mode = 'all'`. This is a deliberate backward-compatibility
choice: existing sync rooms continue to work unchanged. Users opt into
`local-only` or `selected` for stricter application-layer isolation. The UI
clearly labels each mode so `all` is never silently presented as selective sync.

## Consequences

### Positive

- Already-populated documents are reconciled when scope narrows or widens.
- Private entities can be excluded from tested room reads and canonical intake.
- Scope-only hides do not erase local canonical entities or claims.
- Existing sync rooms retain legacy behavior under default `all` mode.
- Known remote-owned records are not hidden by later local edits or resync.
- Durable identity recovery closes the localStorage-clearing fail-open path and
  retries transient storage failures without starting duplicate bridges.
- Scope closure through link targets keeps shared subgraphs coherent.

### Negative and residual limits

- **Application-layer only.** Raw out-of-scope payloads can remain in the legacy
  shared Y.Doc/replica and may still be present in synchronized storage or on the
  wire. Canonical-intake filtering in tested flows is not byte-level
  confidentiality and does not complete every #1448 acceptance criterion.
- Per-`(workspaceId, roomId)` document binding, persisted scope/manifests,
  isolated workspaces, and file-bundle filtering remain deferred.
- `selected` mode scope is session-state only. Persistence requires a separate
  schema/migration decision.
- Link-target closure means selecting entity A also shares entities linked from
  A. Users must understand this transitive sharing.
- Null legacy origins fail closed; explicit origin metadata is not a substitute
  for peer authentication.
- Cross-tab simultaneous first-run recovery has no atomic single-transaction
  redesign or dedicated concurrent-tab test. Durable-wins convergence is the
  accepted current behavior; the coverage gap remains recorded in Plan 290.

### Neutral

- The `Map`-based lookup pattern (vs `Record`) is used throughout to avoid
  Codacy's Generic Object Injection Sink rule.
- Arrow function shorthands returning void require braces per
  `ESLint8_@typescript-eslint_no-confusing-void-expression`.

## Alternatives Considered

### UI-only filtering (rejected)

Filtering only in the UI would allow bypassing scope via devtools or bugs.
Enforcement must remain below the UI.

### Filtering only `mergeIntoYjs()` input (rejected)

A pre-populated Y.Doc bypasses input filtering. The clean browser baseline merged
50 entities and 10 claims after Local only was selected. Reconciliation must
cover existing raw records as well as new input.

### Full-replace canonical merge (rejected)

Replacing canonical state with the merged remote array deleted unrelated local
records. `commitMergedState()` now unions through `applyRemoteUpdate()`.

### Physical shared-map deletion (rejected)

Records use bare IDs in one global map. Universal `map.delete()` is cross-room
destructive and has unsafe causal/resurrection behavior. Scope-purpose tombstones
hide room reads without deleting the canonical corpus.

### Scope hides as canonical deletes (rejected)

Mutation testing caused local corpus loss and broke concurrent edit/delete
conflict behavior. Canonical delete lookup and local merge base must ignore
scope-only hides.

### Reconciliation on every inbound update (rejected)

It blocked the required Local only positive guest receive control and created
replicated tombstones for remote-owned records, causing room-wide censorship and
resync flapping. Reconciliation is limited to scope/membership/merge/room-hook
paths; inbound updates only read filtered visible state.

### localStorage-only device identity (rejected)

Clearing `dks-device-id` while IndexedDB survived made old D1 records appear
remote to D2 and fail open. The durable replica mirror is required before bridge
writes or transport.

### Default `local-only` (rejected)

Fail-closed default would break every existing sync room. Backward compatibility
requires `all` as the default, with clear UI labeling.

### Per-(workspace, room) Y.Doc binding (deferred)

Binding Y.Doc identity to a `(workspaceId, roomId)` tuple would provide stronger
byte-level and cross-room isolation but requires significant `doc.ts`,
persistence, manifest, and migration refactoring. It remains future work; this
ADR does not claim it is implemented.
