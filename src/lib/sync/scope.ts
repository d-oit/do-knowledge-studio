/**
 * Studio adapter for sync scopes (#1448, Plan 290 PR 1).
 *
 * Wraps the pure dks-core scope functions with Zustand store integration.
 * This is the enforcement point: entities and claims are filtered through
 * the active scope BEFORE they enter the Y.Doc. UI filtering alone is not
 * a security boundary — this module is.
 *
 * The active scope is read from the store. When no scope is set (or the
 * store is unavailable, e.g. in tests), the default (`all` — legacy
 * whole-corpus mode) applies for backward compatibility. Users opt into
 * `local-only` or `selected` for stricter isolation via the UI (PR 3).
 */
import {
  DEFAULT_SYNC_SCOPE,
  computeScopeClosure,
  countScopeEntities,
  filterClaimsByScope,
  filterEntitiesByScope,
  type SyncScope,
} from 'dks-core'
import type { Entity, Claim } from '@/lib/studio/types'
import { useStudioStore } from '@/lib/studio/store'

/**
 * Reads the active sync scope from the store. Falls back to DEFAULT_SYNC_SCOPE
 * (`all`, the legacy mode) when the store or scope is unavailable.
 */
export function getActiveSyncScope(): SyncScope {
  try {
    return useStudioStore.getState().syncScope ?? DEFAULT_SYNC_SCOPE
  } catch {
    return DEFAULT_SYNC_SCOPE
  }
}

/**
 * Filters entities through the active sync scope. Only entities in the scope
 * closure are returned — these are the ONLY entities that may enter a Y.Doc.
 */
export function filterEntitiesForSync(entities: Entity[]): Entity[] {
  const scope = getActiveSyncScope()
  return filterEntitiesByScope(entities, scope)
}

/**
 * Filters claims through the active sync scope. A claim is included only
 * when its parent entity passes the scope filter.
 */
export function filterClaimsForSync(claims: Claim[], entities: Entity[]): Claim[] {
  const scope = getActiveSyncScope()
  return filterClaimsByScope(claims, scope, entities)
}

/**
 * The records a share may carry under `scope` (#1448, file-bundle boundary).
 *
 * One composition point for every share surface. The room path filters through
 * {@link filterEntitiesForSync} inside the bridge; the file bundle used to pass
 * the whole corpus straight into `buildSyncBundle`, so a share file leaked
 * exactly what the room path was fixed to stop leaking. Selecting the records
 * here — rather than inside `buildSyncBundle` — keeps that module pure (it has
 * no store access), and gives callers the excluded counts they must show before
 * a user hands a file to someone else.
 *
 * `excludedEntities`/`excludedClaims` count what the scope withheld. They exist
 * so the UI can say "3 of 12 entities" instead of silently narrowing a share.
 */
export interface ShareScopeSelection {
  /** Active scope mode, for the caller's messaging. */
  readonly mode: SyncScope['mode']
  /** Entities the scope allows into the share. */
  readonly entities: Entity[]
  /** Claims whose parent entity the scope allows into the share. */
  readonly claims: Claim[]
  /** Entities withheld by the scope. */
  readonly excludedEntities: number
  /** Claims withheld by the scope. */
  readonly excludedClaims: number
}

/**
 * Selects the entities and claims a share may carry under `scope`.
 *
 * `claims` are filtered against the FULL entity list, not the filtered one:
 * `filterClaimsByScope` resolves each claim's parent through the scope closure,
 * and passing the already-filtered list would just re-derive the same closure
 * more slowly (and would drop nothing extra, since the closure is identical).
 */
export function selectRecordsForShare(
  entities: Entity[],
  claims: Claim[],
  scope: SyncScope = getActiveSyncScope(),
): ShareScopeSelection {
  const sharedEntities = filterEntitiesByScope(entities, scope)
  const sharedClaims = filterClaimsByScope(claims, scope, entities)
  return {
    mode: scope.mode,
    entities: sharedEntities,
    claims: sharedClaims,
    excludedEntities: entities.length - sharedEntities.length,
    excludedClaims: claims.length - sharedClaims.length,
  }
}

/**
 * Returns scope counts for UI display: how many entities would be shared
 * under the active scope.
 */
export function getScopeCounts(entities: Entity[]): {
  included: number
  excluded: number
  total: number
} {
  const scope = getActiveSyncScope()
  return countScopeEntities(scope, entities)
}

/**
 * Returns the set of entity IDs that pass the active scope filter. Used by
 * the bridge to determine which entities may be written to the Y.Doc.
 */
export function getScopeEntityIds(entities: Entity[]): Set<string> {
  const scope = getActiveSyncScope()
  return computeScopeClosure(scope, entities)
}

/**
 * Computes the scope delta for the bridge: which entity IDs are newly in
 * scope (write), which are newly out of scope (tombstone), and whether
 * filtering is active at all.
 *
 * In `all` mode (the default), `filterActive` is false — the bridge should
 * skip scope filtering entirely for backward compatibility.
 *
 * @param currentEntities - Current canonical entities
 * @param previousScopeIds - Entity IDs that were in scope on the last sync pass
 * @returns `{ inScope, outOfScope, filterActive }`
 */
export function computeScopeDelta(
  currentEntities: Entity[],
  previousScopeIds: Set<string>,
): { inScope: Set<string>; outOfScope: Set<string>; filterActive: boolean } {
  const scope = getActiveSyncScope()
  if (scope.mode === 'all') {
    return { inScope: new Set(), outOfScope: new Set(), filterActive: false }
  }
  const inScope = getScopeEntityIds(currentEntities)
  const outOfScope = new Set<string>()
  for (const id of previousScopeIds) {
    if (!inScope.has(id)) outOfScope.add(id)
  }
  return { inScope, outOfScope, filterActive: true }
}
