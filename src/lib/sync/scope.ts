/**
 * Studio adapter for sync scopes (#1448, Plan 290 PR 1).
 *
 * Wraps the pure dks-core scope functions with Zustand store integration.
 * This is the enforcement point: entities and claims are filtered through
 * the active scope BEFORE they enter the Y.Doc. UI filtering alone is not
 * a security boundary — this module is.
 *
 * The active scope is read from the store. When no scope is set (or the
 * store is unavailable, e.g. in tests), the fail-closed default
 * (`local-only`) applies: nothing is shared.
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
 * Reads the active sync scope from the store. Falls back to the fail-closed
 * default (local-only) when the store is unavailable.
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
