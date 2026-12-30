import { z } from 'zod'
import * as Y from 'yjs'
import { compareClocks, nextRecordClock, readRecordClock, type CausalClock, type RecordKind } from './causality'
import { getDeviceId } from './discovery'
import { getCurrentRoomId, getSyncDoc } from './doc'

/** Tombstones are permanent: no automatic compaction is safe without peer acknowledgements. */
const CAUSAL_CLOCK_SCHEMA = z.record(
  z.string().min(1),
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
)

/** Why a record is hidden from a room. Absent means a legacy canonical delete. */
export type TombstonePurpose = 'delete' | 'scope'

/** Zod schema for a room-scoped, causally ordered tombstone record. */
export const TombstoneSchema = z.object({
  id: z.string().min(1),
  roomId: z.string().min(1),
  deletedAt: z.string().min(1),
  deletedBy: z.string().min(1),
  kind: z.enum(['entities', 'claims']).optional(),
  clock: CAUSAL_CLOCK_SCHEMA.optional(),
  purpose: z.enum(['delete', 'scope']).optional(),
})

/** Type inferred from the Tombstone schema. */
export type Tombstone = z.infer<typeof TombstoneSchema>

/** Yjs map key storing tombstone records, persisted in the IndexedDB-backed doc. */
const TOMBSTONES_KEY = 'tombstones'

/**
 * Keep legacy delete keys unchanged. Scope keys have a distinct suffix so a
 * scope hide never overwrites a real delete (or vice versa) for the same ID.
 */
const tombstoneKey = (
  roomId: string,
  id: string,
  kind: RecordKind,
  purpose: TombstonePurpose = 'delete',
): string => JSON.stringify(
  purpose === 'scope' ? [roomId, kind, id, purpose] : [roomId, kind, id],
)

const findTombstoneMap = (): Y.Map<Record<string, unknown>> | null => {
  const value = getSyncDoc().meta.get(TOMBSTONES_KEY)
  return value instanceof Y.Map ? value as Y.Map<Record<string, unknown>> : null
}
/**
 * Read matching tombstones across all known rooms only when no room identity
 * is available (for example, during IndexedDB restore before a room is joined).
 * Room-scoped lookups remain isolated once a session selects its room.
 */
const getMatchingTombstones = (id: string, kind: RecordKind): Tombstone[] => {
  const map = findTombstoneMap()
  if (!map) return []
  const matches: Tombstone[] = []
  map.forEach((data) => {
    const result = TombstoneSchema.safeParse(data)
    if (!result.success) return
    const tombstone = result.data
    if (tombstone.id !== id || (tombstone.kind && tombstone.kind !== kind)) return
    matches.push(tombstone)
  })
  return matches
}

/** Read matching tombstones by direct room keys, or across rooms without one. */
const getActiveTombstones = (id: string, kind: RecordKind): Tombstone[] => {
  const roomId = getCurrentRoomId()
  if (roomId === null) return getMatchingTombstones(id, kind)
  const map = findTombstoneMap()
  if (!map) return []
  const keys = [
    tombstoneKey(roomId, id, kind),
    tombstoneKey(roomId, id, kind, 'scope'),
    JSON.stringify([roomId, id]),
  ]
  const matches: Tombstone[] = []
  for (const key of keys) {
    const result = TombstoneSchema.safeParse(map.get(key))
    if (!result.success) continue
    const tombstone = result.data
    if (tombstone.roomId === roomId && tombstone.id === id &&
        (!tombstone.kind || tombstone.kind === kind)) matches.push(tombstone)
  }
  return matches
}

/** Get or create the tombstones Yjs map within the sync document metadata. */
export function getTombstoneMap(): Y.Map<Record<string, unknown>> {
  const existing = findTombstoneMap()
  if (existing) return existing
  const map = new Y.Map<Record<string, unknown>>()
  getSyncDoc().meta.set(TOMBSTONES_KEY, map)
  return map
}

/** Record a tombstone for a deleted or scope-hidden record in its active room. */
export function addTombstone(
  id: string,
  deletedBy?: string,
  kind: RecordKind = 'entities',
  purpose: TombstonePurpose = 'delete',
): void {
  const roomId = getCurrentRoomId() ?? 'local'
  const deviceId = deletedBy ?? getDeviceId()
  const existing = getActiveTombstones(id, kind)
  const clock = nextRecordClock(
    [readRecordClock(kind, id), ...existing.map((tombstone) => tombstone.clock ?? {})],
    deviceId,
  )
  getTombstoneMap().set(tombstoneKey(roomId, id, kind, purpose), {
    id,
    roomId,
    kind,
    deletedAt: new Date().toISOString(),
    deletedBy: deviceId,
    clock,
    ...(purpose === 'scope' ? { purpose } : {}),
  })
}

/** Select the dominant tombstone, preferring a real delete on a concurrent tie. */
const selectDominantTombstone = (candidates: Tombstone[]): Tombstone | null => {
  let selected: Tombstone | null = null
  for (const candidate of candidates) {
    if (selected === null) {
      selected = candidate
      continue
    }
    const relation = compareClocks(candidate.clock ?? {}, selected.clock ?? {})
    if (relation === 1 || (relation === null && candidate.purpose !== 'scope' && selected.purpose === 'scope')) {
      selected = candidate
    }
  }
  return selected
}

/** Return the dominant active-room tombstone of either purpose. */
export function getTombstone(id: string, kind: RecordKind = 'entities'): Tombstone | null {
  return selectDominantTombstone(getActiveTombstones(id, kind))
}

/** Return only real delete tombstones; scope hides never enter delete conflicts. */
export function getCanonicalDeleteTombstone(
  id: string,
  kind: RecordKind = 'entities',
): Tombstone | null {
  return selectDominantTombstone(
    getActiveTombstones(id, kind).filter((tombstone) => tombstone.purpose !== 'scope'),
  )
}

/** Return a clock that observes every active-room tombstone for a record. */
export function getTombstoneClock(id: string, kind: RecordKind = 'entities'): CausalClock {
  const clock: CausalClock = {}
  for (const tombstone of getActiveTombstones(id, kind)) {
    for (const [device, counter] of Object.entries(tombstone.clock ?? {})) {
      clock[device] = Math.max(clock[device] ?? 0, counter)
    }
  }
  return clock
}

/** Check whether any dominant tombstone matching the supplied purpose hides an ID. */
const hasDominantTombstone = (
  id: string,
  kind: RecordKind,
  recordClock: CausalClock,
  accepts: (tombstone: Tombstone) => boolean,
): boolean => getActiveTombstones(id, kind).some((tombstone) =>
  accepts(tombstone) &&
  (!tombstone.clock || compareClocks(tombstone.clock, recordClock) === 1),
)

/** Check whether an ID has a dominant room tombstone of either purpose. */
export function isTombstoned(id: string, kind: RecordKind = 'entities', recordClock: CausalClock = {}): boolean {
  return hasDominantTombstone(id, kind, recordClock, () => true)
}

/** Check only canonical deletes; scope-only hides must not erase local corpus state. */
export function isCanonicallyDeleted(
  id: string,
  kind: RecordKind = 'entities',
  recordClock: CausalClock = {},
): boolean {
  return hasDominantTombstone(id, kind, recordClock, (tombstone) => tombstone.purpose !== 'scope')
}

/** Check whether a dominant scope-only tombstone hides an ID. */
export function isScopeTombstoned(
  id: string,
  kind: RecordKind = 'entities',
  recordClock: CausalClock = {},
): boolean {
  return hasDominantTombstone(id, kind, recordClock, (tombstone) => tombstone.purpose === 'scope')
}

/** Return all validated tombstones for the active room. */
export function getAllTombstones(): Tombstone[] {
  const roomId = getCurrentRoomId()
  const map = findTombstoneMap()
  if (!map) return []
  const tombstones: Tombstone[] = []
  map.forEach((data) => {
    const result = TombstoneSchema.safeParse(data)
    if (result.success && (roomId === null || result.data.roomId === roomId)) {
      tombstones.push(result.data)
    }
  })
  return tombstones
}


/** Destructive room-scoped override; unsafe while any offline peer may rejoin. */
export function clearTombstones(): void {
  const roomId = getCurrentRoomId() ?? 'local'
  const map = getTombstoneMap()
  map.forEach((data, key) => {
    const result = TombstoneSchema.safeParse(data)
    if (result.success && result.data.roomId === roomId) map.delete(key)
  })
}
