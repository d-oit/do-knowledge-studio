import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { SYNC_SCOPE_SCHEMA_VERSION, type SyncScopeMode } from 'dks-core'
import { useStudioStore } from '@/lib/studio/store'
import { makeClaim, makeEntity, resetStore } from '@/lib/studio/test-helpers'
import {
  applyRemoteUpdate,
  commitMergedState,
  destroyBridge,
  getYjsClaims,
  getYjsEntities,
  mergeIntoYjs,
  startBidirectionalSync,
} from './bridge'
import { readRecordClock } from './causality'
import { getDeviceId } from './discovery'
import { destroy, getDoc, getSyncDoc, joinRoom, onRoomJoin } from './doc'
import { addTombstone, getAllTombstones, getTombstone } from './tombstones'

const mockProviders: Array<{ roomName: string; destroy: ReturnType<typeof vi.fn> }> = []
const mockPersistenceMetadata = new Map<string, unknown>()

vi.mock('y-webrtc', () => ({
  WebrtcProvider: class MockWebrtcProvider {
    awareness = { on: vi.fn(), off: vi.fn() }
    destroy = vi.fn()
    connect = vi.fn()
    disconnect = vi.fn()

    constructor(roomName: string, _doc: Y.Doc) {
      mockProviders.push({ roomName, destroy: this.destroy })
    }
  },
}))

vi.mock('y-indexeddb', () => ({
  IndexeddbPersistence: class MockIndexeddbPersistence {
    whenSynced = Promise.resolve()
    synced = true
    destroy = vi.fn()
    get = (key: string): Promise<unknown> => Promise.resolve(mockPersistenceMetadata.get(key))
    set = (key: string, value: unknown): Promise<void> => {
      mockPersistenceMetadata.set(key, value)
      return Promise.resolve()
    }
  },
}))

const setScope = (mode: SyncScopeMode, entityIds: string[] = []): void => {
  useStudioStore.getState().setSyncScope({
    schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
    mode,
    entityIds,
  })
}

const ids = (entities: Array<{ id: string }>): string[] => entities.map((entity) => entity.id)

beforeEach(() => {
  destroyBridge()
  destroy()
  resetStore({ entities: [], claims: [] })
  setScope('all')
  mockProviders.length = 0
  mockPersistenceMetadata.clear()
})

afterEach(() => {
  destroyBridge()
  destroy()
  setScope('all')
})

describe('pre-populated document scope reconciliation', () => {
  it('narrows on a scope-only change without deleting canonical records', () => {
    const shared = makeEntity({ id: 'shared', name: 'Shared' })
    const privateEntity = makeEntity({ id: 'private', name: 'Private' })
    const privateClaim = makeClaim({ id: 'private-claim', entityId: privateEntity.id })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [shared, privateEntity], claims: [privateClaim] })
    expect(ids(getYjsEntities())).toEqual(['shared', 'private'])

    setScope('selected', [shared.id])

    expect(ids(getYjsEntities())).toEqual([shared.id])
    expect(getYjsClaims()).toEqual([])
    expect(useStudioStore.getState().entities).toEqual([shared, privateEntity])
    expect(useStudioStore.getState().claims).toEqual([privateClaim])
    expect(getTombstone(privateEntity.id)).toMatchObject({ purpose: 'scope', roomId: 'local' })
    expect(getTombstone(privateClaim.id, 'claims')).toMatchObject({ purpose: 'scope' })
  })

  it('restores canonical records when the scope widens again', () => {
    const shared = makeEntity({ id: 'shared' })
    const privateEntity = makeEntity({ id: 'private' })
    const privateClaim = makeClaim({ id: 'private-claim', entityId: privateEntity.id })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [shared, privateEntity], claims: [privateClaim] })
    setScope('selected', [shared.id])
    expect(ids(getYjsEntities())).toEqual([shared.id])

    setScope('all')

    expect(ids(getYjsEntities())).toEqual(expect.arrayContaining([shared.id, privateEntity.id]))
    expect(ids(getYjsClaims())).toEqual([privateClaim.id])
    expect(useStudioStore.getState().entities).toEqual([shared, privateEntity])
    expect(useStudioStore.getState().claims).toEqual([privateClaim])
  })

  it('returns an empty local-only merge and preserves the canonical corpus on commit', () => {
    const privateEntity = makeEntity({ id: 'private' })
    const privateClaim = makeClaim({ id: 'private-claim', entityId: privateEntity.id })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [privateEntity], claims: [privateClaim] })
    setScope('local-only')

    const result = mergeIntoYjs(
      useStudioStore.getState().entities,
      useStudioStore.getState().claims,
    )

    expect(result.merged).toEqual({ entities: [], claims: [] })
    expect(commitMergedState(result.merged.entities, result.merged.claims)).toBe(true)
    expect(useStudioStore.getState().entities).toEqual([privateEntity])
    expect(useStudioStore.getState().claims).toEqual([privateClaim])
  })

  it('reconciles under the new room ID before provider construction', () => {
    const shared = makeEntity({ id: 'shared' })
    const privateEntity = makeEntity({ id: 'private' })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [shared, privateEntity], claims: [] })
    setScope('selected', [shared.id])
    let observation: { roomId: string; entityIds: string[]; providerCount: number } | null = null
    const unsubscribe = onRoomJoin((roomId) => {
      observation = {
        roomId,
        entityIds: ids(getYjsEntities()),
        providerCount: mockProviders.length,
      }
    })

    joinRoom('room-b')

    expect(observation).toEqual({ roomId: 'room-b', entityIds: [shared.id], providerCount: 0 })
    expect(mockProviders).toHaveLength(1)
    expect(getTombstone(privateEntity.id)).toMatchObject({ purpose: 'scope', roomId: 'room-b' })
    expect(useStudioStore.getState().entities).toEqual([shared, privateEntity])
    unsubscribe()
  })

  it('preserves scope-hidden canonical records on inbound updates without resurrection', () => {
    const shared = makeEntity({ id: 'shared' })
    const privateEntity = makeEntity({ id: 'private' })
    const privateClaim = makeClaim({ id: 'private-claim', entityId: privateEntity.id })
    const remoteShared = makeEntity({ id: 'remote-shared', name: 'Remote shared' })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [shared, privateEntity], claims: [privateClaim] })
    setScope('selected', [shared.id, remoteShared.id])
    const privateClockBefore = readRecordClock('entities', privateEntity.id)
    const peer = new Y.Doc()
    peer.getMap<Record<string, unknown>>('entities').set(remoteShared.id, {
      ...remoteShared,
      __syncClock: { 'peer-device': 1 },
    })

    Y.applyUpdate(getDoc(), Y.encodeStateAsUpdate(peer))

    expect(ids(useStudioStore.getState().entities)).toEqual(
      expect.arrayContaining([shared.id, privateEntity.id, remoteShared.id]),
    )
    expect(useStudioStore.getState().claims).toEqual([privateClaim])
    expect(ids(getYjsEntities())).not.toContain(privateEntity.id)
    expect(ids(getYjsEntities())).toContain(remoteShared.id)
    expect(readRecordClock('entities', privateEntity.id)).toEqual(privateClockBefore)
    peer.destroy()
  })

  it('does not ingest a pre-populated scope-hidden record into a peer canonical corpus', () => {
    const privateEntity = makeEntity({ id: 'private-prepopulated' })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [privateEntity], claims: [] })
    setScope('local-only')
    const wireUpdate = Y.encodeStateAsUpdate(getDoc())

    // Rebind the module-level doc/store to an empty peer and apply A's real
    // wire update. The raw payload remains in the update; the scope tombstone
    // must keep it out of B's canonical corpus and room reads.
    destroyBridge()
    destroy()
    resetStore({ entities: [], claims: [] })
    setScope('all')
    startBidirectionalSync()
    Y.applyUpdate(getDoc(), wireUpdate)

    expect(useStudioStore.getState().entities).toEqual([])
    expect(getYjsEntities()).toEqual([])
  })

  it('accepts inbound guest edits without tombstoning or rewriting remote-owned records', () => {
    const privateEntity = makeEntity({ id: 'private' })
    const guest = makeEntity({ id: 'guest', name: 'Guest' })
    startBidirectionalSync()
    useStudioStore.setState({ entities: [privateEntity], claims: [] })
    setScope('local-only')
    const peer = new Y.Doc()
    const peerEntities = peer.getMap<Record<string, unknown>>('entities')
    peerEntities.set(guest.id, {
      ...guest,
      __syncClock: { 'peer-device': 1 },
      __syncOrigin: 'peer-device',
    })

    Y.applyUpdate(getDoc(), Y.encodeStateAsUpdate(peer))

    expect(ids(useStudioStore.getState().entities)).toEqual(
      expect.arrayContaining([privateEntity.id, guest.id]),
    )
    expect(ids(getYjsEntities())).toEqual([guest.id])
    expect(getTombstone(guest.id)).toBeNull()
    expect(readRecordClock('entities', guest.id)).toEqual({ 'peer-device': 1 })

    const updatedGuest = { ...guest, name: 'Guest updated', updatedAt: '2999-01-02T00:00:00.000Z' }
    peerEntities.set(guest.id, {
      ...updatedGuest,
      __syncClock: { 'peer-device': 2 },
      __syncOrigin: 'peer-device',
    })
    Y.applyUpdate(getDoc(), Y.encodeStateAsUpdate(peer))

    expect(useStudioStore.getState().entities.find((entity) => entity.id === guest.id)?.name)
      .toBe('Guest updated')
    expect(useStudioStore.getState().entities.find((entity) => entity.id === privateEntity.id))
      .toEqual(privateEntity)
    expect(ids(getYjsEntities())).toEqual([guest.id])
    expect(getTombstone(guest.id)).toBeNull()
    expect(readRecordClock('entities', guest.id)).toEqual({ 'peer-device': 2 })

    // A local edit must not censor the guest's record for its owner or peers.
    useStudioStore.getState().commitEntity({ ...privateEntity, name: 'Local edit' })
    expect(ids(getYjsEntities())).toEqual([guest.id])
    expect(getTombstone(guest.id)).toBeNull()
    expect(readRecordClock('entities', guest.id)).toEqual({ 'peer-device': 2 })
    expect(getSyncDoc().entities.get(guest.id)?.__syncOrigin).toBe('peer-device')

    // Widening rewrites canonical records without taking remote authorship.
    setScope('all')
    expect(getSyncDoc().entities.get(guest.id)?.__syncOrigin).toBe('peer-device')
    expect(getSyncDoc().entities.get(privateEntity.id)?.__syncOrigin).toBe(getDeviceId())
    peer.destroy()
  })

  it('keeps scope hides distinct from canonical delete tombstones', () => {
    const local = makeEntity({ id: 'shared-id' })
    addTombstone(local.id, undefined, 'entities', 'scope')
    expect(applyRemoteUpdate([], [], [local], []).entities).toEqual([local])

    addTombstone(local.id)

    expect(applyRemoteUpdate([], [], [local], []).entities).toEqual([])
    expect(getAllTombstones()).toHaveLength(2)
    expect(getTombstone(local.id)?.purpose).not.toBe('scope')
  })
})
