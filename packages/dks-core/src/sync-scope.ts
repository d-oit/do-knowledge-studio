/**
 * Sync scope model (#1448, Plan 290 PR 1).
 *
 * Defines what subset of the canonical library enters a sync room. A scope is
 * enforced at the Y.Doc write boundary (bridge.ts), not just in the UI — UI
 * filtering alone is not a security boundary.
 *
 * Three modes:
 * - `local-only`: nothing leaves the device (sync disabled for this workspace)
 * - `selected`: only explicitly chosen entities (+ their claims/links for
 *   coherence) are shared
 * - `all`: legacy whole-corpus mode, clearly disclosed as sharing everything
 *
 * Pure functions only — no React, no Zustand, no IndexedDB. The Studio adapter
 * (src/lib/sync/scope.ts) wires these to the store.
 */

/** Current schema version for persisted scope records. */
export const SYNC_SCOPE_SCHEMA_VERSION = 1

/** Sync scope mode. */
export type SyncScopeMode = 'local-only' | 'selected' | 'all'

/** A sync scope: what subset of the library enters a room. */
export interface SyncScope {
  /** Schema version for migration support. */
  schemaVersion: number
  /** Scope mode. */
  mode: SyncScopeMode
  /**
   * Explicitly selected entity IDs (only meaningful when mode === 'selected').
   * Claims and links needed for coherence are computed via
   * `computeScopeClosure`, not stored here.
   */
  entityIds: string[]
}

/**
 * Default scope: `all` (legacy whole-corpus mode) for backward compatibility.
 * Existing sync rooms continue to work unchanged. Users opt into `local-only`
 * or `selected` for stricter isolation — the UI (PR 3) makes the active mode
 * visible and clearly labeled, per #1448 acceptance criteria.
 */
export const DEFAULT_SYNC_SCOPE: SyncScope = {
  schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
  mode: 'all',
  entityIds: [],
}

/** Minimal entity shape needed for scope filtering. */
export interface ScopedEntityLike {
  id: string
  links?: { targetId: string; relation: string }[] | undefined
}

/** Minimal claim shape needed for scope filtering. */
export interface ScopedClaimLike {
  id: string
  entityId: string
}

/**
 * Computes the full set of entity IDs that belong in a scope, including
 * dependency closure: entities linked from selected entities are included so
 * the shared subset remains coherent.
 *
 * @param scope - The sync scope
 * @param allEntities - All entities in the canonical library
 * @returns Set of entity IDs that pass the scope filter
 */
export function computeScopeClosure(
  scope: SyncScope,
  allEntities: readonly ScopedEntityLike[],
): Set<string> {
  if (scope.mode === 'local-only') return new Set()
  if (scope.mode === 'all') return new Set(allEntities.map((e) => e.id))

  // mode === 'selected': start with explicitly selected IDs that actually
  // exist, then expand through link targets so the shared subgraph is
  // coherent. Selected IDs that don't exist are ignored (fail-closed).
  const entityById = new Map(allEntities.map((e) => [e.id, e]))
  const included = new Set(scope.entityIds.filter((id) => entityById.has(id)))
  const queue = [...included]

  while (queue.length > 0) {
    const id = queue.shift()
    if (id === undefined) continue
    const entity = entityById.get(id)
    if (entity === undefined) continue
    for (const link of entity.links ?? []) {
      if (!included.has(link.targetId) && entityById.has(link.targetId)) {
        included.add(link.targetId)
        queue.push(link.targetId)
      }
    }
  }

  return included
}

/**
 * Filters entities through a sync scope. Returns only entities whose IDs are
 * in the scope closure. In `all` mode, returns all entities unconditionally
 * (legacy whole-corpus mode — no filtering).
 */
export function filterEntitiesByScope<T extends ScopedEntityLike>(
  entities: readonly T[],
  scope: SyncScope,
): T[] {
  if (scope.mode === 'all') return [...entities]
  if (scope.mode === 'local-only') return []
  const closure = computeScopeClosure(scope, entities)
  return entities.filter((e) => closure.has(e.id))
}

/**
 * Filters claims through a sync scope. A claim is included only when its
 * parent entity is in the scope closure. In `all` mode, returns all claims
 * unconditionally (legacy mode — no filtering).
 */
export function filterClaimsByScope<T extends ScopedClaimLike>(
  claims: readonly T[],
  scope: SyncScope,
  allEntities: readonly ScopedEntityLike[],
): T[] {
  if (scope.mode === 'all') return [...claims]
  if (scope.mode === 'local-only') return []
  const closure = computeScopeClosure(scope, allEntities)
  return claims.filter((c) => closure.has(c.entityId))
}

/**
 * Counts how many entities would be shared under a scope, for UI display.
 * Returns `{ included, excluded, total }`.
 */
export function countScopeEntities(
  scope: SyncScope,
  allEntities: readonly ScopedEntityLike[],
): { included: number; excluded: number; total: number } {
  const total = allEntities.length
  const closure = computeScopeClosure(scope, allEntities)
  const included = closure.size
  return { included, excluded: total - included, total }
}
