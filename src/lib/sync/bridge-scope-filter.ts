/**
 * Scope-aware outbound write helpers (#1448, Plan 290 PR 2).
 *
 * Extracted from bridge.ts to keep it under the 500 LOC limit. These
 * functions implement the Y.Doc write-boundary scope enforcement: only
 * entities/claims in the active scope are written; entities that left scope
 * receive scope-purpose tombstones so peers drop them from room reads.
 */
import type { Entity, Claim } from '@/lib/studio/types'
import type { SyncDoc } from './types'
import { entityToYMap, claimToYMap, sameEntityPayload, sameClaimPayload } from './types'
import { clockFromRecord, originFromRecord, setVersionedRecord, type RecordKind } from './causality'
import { getDeviceId } from './discovery'
import { addTombstone, getTombstoneClock, isTombstoned } from './tombstones'

/** Hide an existing raw record without turning scope removal into a local delete. */
const hideFromScope = (sync: SyncDoc, kind: RecordKind, id: string): void => {
  const data = sync[kind].get(id)
  if (!data) return
  const origin = originFromRecord(data)
  if (origin !== null && origin !== getDeviceId()) return
  const clock = clockFromRecord(data)
  if (!isTombstoned(id, kind, clock)) addTombstone(id, undefined, kind, 'scope')
}

/**
 * Writes changed in-scope entities to the Y.Doc and tombstones out-of-scope
 * or deleted ones. Returns nothing — mutates the Y.Doc inside the caller's
 * transaction. `forceWrite` re-evaluates membership on a scope-only change.
 */
export function writeScopedEntities(
  sync: SyncDoc,
  currentEntities: Entity[],
  previousEntities: Entity[],
  inScope: Set<string>,
  outOfScope: Set<string>,
  filterActive: boolean,
  forceWrite = false,
): void {
  // In `all` mode (filterActive=false), write everything — legacy behavior.
  if (!filterActive) {
    const previousEntityById = new Map<string, Entity>()
    for (const entity of previousEntities) previousEntityById.set(entity.id, entity)
    for (const entity of currentEntities) {
      const previous = previousEntityById.get(entity.id)
      if (forceWrite || !previous || !sameEntityPayload(previous, entity)) {
        setVersionedRecord(sync.entities, 'entities', entity.id, entityToYMap(entity), getTombstoneClock(entity.id))
      }
      previousEntityById.delete(entity.id)
    }
    for (const entity of previousEntityById.values()) addTombstone(entity.id)
    return
  }

  // Tombstone entities that left scope without deleting canonical local state.
  for (const id of outOfScope) hideFromScope(sync, 'entities', id)

  const previousEntityById = new Map<string, Entity>()
  for (const entity of previousEntities) previousEntityById.set(entity.id, entity)
  for (const entity of currentEntities) {
    if (!inScope.has(entity.id)) {
      hideFromScope(sync, 'entities', entity.id)
      previousEntityById.delete(entity.id)
      continue
    }
    const previous = previousEntityById.get(entity.id)
    if (forceWrite || !previous || !sameEntityPayload(previous, entity)) {
      setVersionedRecord(sync.entities, 'entities', entity.id, entityToYMap(entity), getTombstoneClock(entity.id))
    }
    previousEntityById.delete(entity.id)
  }
  for (const entity of previousEntityById.values()) {
    if (inScope.has(entity.id)) addTombstone(entity.id)
    else hideFromScope(sync, 'entities', entity.id)
  }
}

/**
 * Writes changed in-scope claims to the Y.Doc and tombstones out-of-scope
 * or deleted ones. A claim is in scope when its parent entity is in scope.
 */
export function writeScopedClaims(
  sync: SyncDoc,
  currentClaims: Claim[],
  previousClaims: Claim[],
  inScope: Set<string>,
  filterActive: boolean,
  forceWrite = false,
): void {
  // In `all` mode (filterActive=false), write everything — legacy behavior.
  if (!filterActive) {
    const previousClaimById = new Map<string, Claim>()
    for (const claim of previousClaims) previousClaimById.set(claim.id, claim)
    for (const claim of currentClaims) {
      const previous = previousClaimById.get(claim.id)
      if (forceWrite || !previous || !sameClaimPayload(previous, claim)) {
        setVersionedRecord(sync.claims, 'claims', claim.id, claimToYMap(claim), getTombstoneClock(claim.id, 'claims'))
      }
      previousClaimById.delete(claim.id)
    }
    for (const claim of previousClaimById.values()) addTombstone(claim.id, undefined, 'claims')
    return
  }

  const previousClaimById = new Map<string, Claim>()
  for (const claim of previousClaims) previousClaimById.set(claim.id, claim)
  for (const claim of currentClaims) {
    if (!inScope.has(claim.entityId)) {
      hideFromScope(sync, 'claims', claim.id)
      previousClaimById.delete(claim.id)
      continue
    }
    const previous = previousClaimById.get(claim.id)
    if (forceWrite || !previous || !sameClaimPayload(previous, claim)) {
      setVersionedRecord(sync.claims, 'claims', claim.id, claimToYMap(claim), getTombstoneClock(claim.id, 'claims'))
    }
    previousClaimById.delete(claim.id)
  }
  for (const claim of previousClaimById.values()) {
    if (inScope.has(claim.entityId)) addTombstone(claim.id, undefined, 'claims')
    else hideFromScope(sync, 'claims', claim.id)
  }
}
