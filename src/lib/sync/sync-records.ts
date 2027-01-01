/**
 * Y.Doc record access and scope reconciliation (#1448, Plan 290 follow-up).
 *
 * Scope tombstones hide records from room reads without deleting the canonical
 * corpus. Reconciliation runs before room transport and on scope-only changes;
 * every write uses ORIGIN_OUTBOUND so the inbound bridge cannot re-enter it.
 */
import { computeScopeClosure } from 'dks-core'
import type { Claim, Entity } from '@/lib/studio/types'
import {
  clockFromRecord,
  originFromRecord,
  readRecordClock,
  setVersionedRecord,
  type CausalClock,
  type RecordKind,
} from './causality'
import { getDoc, getSyncDoc } from './doc'
import { getDeviceId } from './discovery'
import { validateInboundClaim, validateInboundEntity } from './inbound'
import { ORIGIN_OUTBOUND } from './merge-reconciliation'
import { getActiveSyncScope } from './scope'
import {
  addTombstone,
  getTombstoneClock,
  isCanonicallyDeleted,
  isScopeTombstoned,
  isTombstoned,
} from './tombstones'
import { claimToYMap, entityToYMap } from './types'

interface RawRecord<T> {
  value: T
  clock: CausalClock
  origin: string | null
}

interface RawSnapshot {
  entities: RawRecord<Entity>[]
  claims: RawRecord<Claim>[]
  entityIds: string[]
  claimIds: string[]
}

/** Visible records returned to merge and inbound canonical-state paths. */
export interface SyncRecordSnapshot {
  entities: Entity[]
  claims: Claim[]
}

/** IDs that write-back must not resurrect over a dominant scope tombstone. */
export function getScopeHiddenRecordIds(records: SyncRecordSnapshot): {
  entities: Set<string>
  claims: Set<string>
} {
  const entities = new Set<string>()
  const claims = new Set<string>()
  for (const entity of records.entities) {
    if (isScopeTombstoned(entity.id, 'entities', readRecordClock('entities', entity.id))) {
      entities.add(entity.id)
    }
  }
  for (const claim of records.claims) {
    if (isScopeTombstoned(claim.id, 'claims', readRecordClock('claims', claim.id))) {
      claims.add(claim.id)
    }
  }
  return { entities, claims }
}

const readRawEntities = (): RawRecord<Entity>[] => {
  const records: RawRecord<Entity>[] = []
  getSyncDoc().entities.forEach((data, id) => {
    const result = validateInboundEntity(data)
    if (!result.success || result.data.id !== id) return
    records.push({ value: result.data, clock: clockFromRecord(data), origin: originFromRecord(data) })
  })
  return records
}

const readRawClaims = (): RawRecord<Claim>[] => {
  const records: RawRecord<Claim>[] = []
  getSyncDoc().claims.forEach((data, id) => {
    const result = validateInboundClaim(data)
    if (!result.success || result.data.id !== id) return
    records.push({ value: result.data, clock: clockFromRecord(data), origin: originFromRecord(data) })
  })
  return records
}

const readRawSnapshot = (): RawSnapshot => {
  const sync = getSyncDoc()
  const entityIds: string[] = []
  const claimIds: string[] = []
  sync.entities.forEach((_data, id) => { entityIds.push(id) })
  sync.claims.forEach((_data, id) => { claimIds.push(id) })
  return {
    entities: readRawEntities(),
    claims: readRawClaims(),
    entityIds,
    claimIds,
  }
}

const visibleEntities = (records: RawRecord<Entity>[]): Entity[] => records
  .filter(({ value, clock }) => !isTombstoned(value.id, 'entities', clock))
  .map(({ value }) => value)

const visibleClaims = (records: RawRecord<Claim>[]): Claim[] => records
  .filter(({ value, clock }) => !isTombstoned(value.id, 'claims', clock))
  .map(({ value }) => value)

/** Read all non-tombstoned entities from the Yjs sync document. */
export function getYjsEntities(): Entity[] {
  return visibleEntities(readRawEntities())
}

/** Read all non-tombstoned claims from the Yjs sync document. */
export function getYjsClaims(): Claim[] {
  return visibleClaims(readRawClaims())
}

/** Write an entity to the Yjs sync document. */
export function setYjsEntity(entity: Entity): void {
  const sync = getSyncDoc()
  setVersionedRecord(
    sync.entities,
    'entities',
    entity.id,
    entityToYMap(entity),
    getTombstoneClock(entity.id),
  )
}

/** Delete an entity from room reads and record a canonical tombstone. */
export function removeYjsEntity(id: string): void {
  addTombstone(id)
}

/** Write a claim to the Yjs sync document. */
export function setYjsClaim(claim: Claim): void {
  const sync = getSyncDoc()
  setVersionedRecord(
    sync.claims,
    'claims',
    claim.id,
    claimToYMap(claim),
    getTombstoneClock(claim.id, 'claims'),
  )
}

/** Delete a claim from room reads and record a canonical tombstone. */
export function removeYjsClaim(id: string): void {
  addTombstone(id, undefined, 'claims')
}

/** Hide local records only; never censor a different device's room records. */
const hideFromScope = (
  id: string,
  kind: RecordKind,
  clock: CausalClock,
  origin: string | null,
): void => {
  // Unknown legacy origins fail closed. A known remote origin is not ours to
  // retract, even when this device's canonical corpus also contains the record.
  if (origin !== null && origin !== getDeviceId()) return
  if (!isTombstoned(id, kind, clock)) addTombstone(id, undefined, kind, 'scope')
}

/**
 * Reconcile an already-populated document with the active scope.
 *
 * Out-of-scope payloads stay in the legacy shared map but are hidden by a
 * room-scoped causal tombstone. Newly in-scope canonical records are written
 * with a clock that observes that tombstone, making scope widening explicit.
 * Canonical Zustand state is never mutated here. Byte-level erasure and
 * cross-room payload isolation still require per-(workspace, room) documents.
 */
export function reconcileDocToScope(
  canonicalEntities: Entity[],
  canonicalClaims: Claim[],
): SyncRecordSnapshot {
  const raw = readRawSnapshot()
  const scope = getActiveSyncScope()
  const visibleRawEntities = raw.entities.filter(
    ({ value, clock }) => !isTombstoned(value.id, 'entities', clock),
  )
  const scopeBase = scope.mode === 'all'
    ? [...raw.entities.map(({ value }) => value), ...canonicalEntities]
    : [...visibleRawEntities.map(({ value }) => value), ...canonicalEntities]
  const inScope = computeScopeClosure(scope, scopeBase)
  const rawEntityById = new Map(raw.entities.map((record) => [record.value.id, record]))
  const rawClaimById = new Map(raw.claims.map((record) => [record.value.id, record]))
  const sync = getSyncDoc()

  getDoc().transact(() => {
    for (const id of raw.entityIds) {
      const record = rawEntityById.get(id)
      const clock = record?.clock ?? readRecordClock('entities', id)
      if (record && inScope.has(id)) continue
      // Invalid records remain untouched in legacy all mode; restrictive
      // scopes fail closed and hide them because their membership is unknown.
      if (scope.mode === 'all') continue
      hideFromScope(id, 'entities', clock, record?.origin ?? null)
    }
    for (const id of raw.claimIds) {
      const record = rawClaimById.get(id)
      const clock = record?.clock ?? readRecordClock('claims', id)
      if (record && inScope.has(record.value.entityId)) continue
      if (scope.mode === 'all') continue
      hideFromScope(id, 'claims', clock, record?.origin ?? null)
    }

    for (const entity of canonicalEntities) {
      if (!inScope.has(entity.id)) continue
      const record = rawEntityById.get(entity.id)
      const clock = record?.clock ?? readRecordClock('entities', entity.id)
      if (isCanonicallyDeleted(entity.id, 'entities', clock)) continue
      // Visible payload conflicts belong to mergeIntoYjs, not reconciliation.
      if (record && !isScopeTombstoned(entity.id, 'entities', clock)) continue
      setVersionedRecord(
        sync.entities,
        'entities',
        entity.id,
        entityToYMap(entity),
        getTombstoneClock(entity.id),
      )
    }
    for (const claim of canonicalClaims) {
      if (!inScope.has(claim.entityId)) continue
      const record = rawClaimById.get(claim.id)
      const clock = record?.clock ?? readRecordClock('claims', claim.id)
      if (isCanonicallyDeleted(claim.id, 'claims', clock)) continue
      if (record && !isScopeTombstoned(claim.id, 'claims', clock)) continue
      setVersionedRecord(
        sync.claims,
        'claims',
        claim.id,
        claimToYMap(claim),
        getTombstoneClock(claim.id, 'claims'),
      )
    }
  }, ORIGIN_OUTBOUND)

  const next = readRawSnapshot()
  return {
    entities: visibleEntities(next.entities),
    claims: visibleClaims(next.claims),
  }
}
