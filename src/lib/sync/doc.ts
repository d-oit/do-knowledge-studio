import * as Y from 'yjs'
import { z } from 'zod'
import { IndexeddbPersistence } from 'y-indexeddb'
import { WebrtcProvider } from 'y-webrtc'
import type { SyncDoc } from './types'
import { getSignalingServers, SIGNALING_SERVERS } from './discovery'
import {
  invalidateDeviceIdentityRecovery,
  restoreDeviceIdentity,
  SYNC_REPLICA_DB_NAME,
} from './device-identity'
import { sameIceServers, toRtcIceServers, type IceServerConfig } from './ice-config'
import { bindCursorAwareness, unbindCursorAwareness } from './cursors'
import { bindPresenceAwareness, unbindPresenceAwareness } from './presence'
import {
  AT_REST_ENCRYPTION_FLAG_KEY,
  AT_REST_MIGRATION_KEY,
  isAtRestEncryptionEnabled,
} from '@/lib/studio/at-rest-session'
/** WebRTC provider for an active collaboration room. */
export type RoomProvider = WebrtcProvider

/** Everything a room join needs; credentials and ICE secrets stay in memory. */
export interface RoomJoinOptions {
  signaling?: string[]
  password?: string
  /** STUN/TURN servers for this room; empty keeps y-webrtc's own defaults. */
  iceServers?: IceServerConfig[]
}
/** Awareness protocol instance for the current provider. */
export type SyncAwareness = WebrtcProvider['awareness']

/** Maximum wait for other tabs to release the plaintext Yjs database. */
const SYNC_REPLICA_DELETE_TIMEOUT_MS = 5_000
/** Prefix for WebRTC room names. */
const ROOM_PREFIX = 'dks-room'
/** Local-only IndexedDB metadata key used to restore tombstone scope offline. */
const LAST_ROOM_ID_KEY = 'lastJoinedRoomId'
/** Schema for local room identity recovered from the browser database. */
const ROOM_ID_SCHEMA = z.string().min(1)

let currentDoc: Y.Doc | null = null
let currentSync: SyncDoc | null = null
let currentPersistence: IndexeddbPersistence | null = null
let currentProvider: WebrtcProvider | null = null
let currentRoomId: string | null = null
let lastRoomId: string | null = null
let currentOpts: RoomJoinOptions | undefined
let connectivityListenersAttached = false

/** Listener runs after room identity changes and before any transport exists. */
export type RoomJoinListener = (roomId: string) => void
const roomJoinListeners = new Set<RoomJoinListener>()

/** Register scope reconciliation that must finish before a provider is built. */
export const onRoomJoin = (listener: RoomJoinListener): (() => void) => {
  roomJoinListeners.add(listener)
  return () => { roomJoinListeners.delete(listener) }
}

const emitRoomJoin = (roomId: string): void => {
  for (const listener of [...roomJoinListeners]) listener(roomId)
}

/**
 * Drop broken WebRTC peers when the browser goes offline and reconnect the
 * provider when it returns. Without this, y-webrtc keeps a dead `webrtcConns`
 * entry and ignores new announce messages, so edits made offline never reach
 * the peer after the network returns.
 */
const handleBrowserOffline = (): void => {
  currentProvider?.disconnect()
}

const handleBrowserOnline = (): void => {
  // A fresh provider gets a new peer id. Older y-webrtc peers can keep a dead
  // `webrtcConns` entry for the previous id, so merely calling connect() can
  // leave the room without a working data channel.
  if (currentRoomId !== null) {
    reconnectRoom()
  }
}

const attachConnectivityListeners = (): void => {
  if (connectivityListenersAttached || typeof window === 'undefined') return
  window.addEventListener('offline', handleBrowserOffline)
  window.addEventListener('online', handleBrowserOnline)
  connectivityListenersAttached = true
}

const detachConnectivityListeners = (): void => {
  if (!connectivityListenersAttached || typeof window === 'undefined') return
  window.removeEventListener('offline', handleBrowserOffline)
  window.removeEventListener('online', handleBrowserOnline)
  connectivityListenersAttached = false
}

/** Get or create the shared Yjs document. */
export const getDoc = (): Y.Doc => {
  if (!currentDoc) {
    currentDoc = new Y.Doc()
  }
  return currentDoc
}

/** Get or create the typed sync document view over the Yjs doc. */
export const getSyncDoc = (): SyncDoc => {
  if (!currentSync) {
    const doc = getDoc()
    currentSync = {
      entities: doc.getMap('entities'),
      claims: doc.getMap('claims'),
      meta: doc.getMap('meta'),
    }
  }
  return currentSync
}

/**
 * Creates the plaintext Yjs replica, unless at-rest encryption is on.
 *
 * `y-indexeddb` stores the whole document as plaintext, which would defeat
 * workspace encryption for every entity and claim (ADR 048 §5). With encryption
 * enabled the document stays in memory for this session only; the canonical
 * corpus remains the durable copy.
 */
const createPersistence = (): IndexeddbPersistence | null => {
  if (isAtRestEncryptionEnabled()) return null
  return new IndexeddbPersistence(SYNC_REPLICA_DB_NAME, getDoc())
}

/** Initialize IndexedDB persistence for the Yjs document and local room context. */
export const initPersistence = async (): Promise<void> => {
  await restoreDeviceIdentity()
  if (!currentPersistence) {
    currentPersistence = createPersistence()
  }
  const persistence = currentPersistence
  if (persistence === null) return
  await persistence.whenSynced

  let persistedRoomId: string | null = null
  try {
    const storedRoomId: unknown = await persistence.get(LAST_ROOM_ID_KEY)
    const parsedRoomId = ROOM_ID_SCHEMA.safeParse(storedRoomId)
    if (parsedRoomId.success) persistedRoomId = parsedRoomId.data
  } catch (error) {
    console.error('Failed to read local sync room metadata', error)
  }

  const roomId = currentRoomId ?? lastRoomId ?? persistedRoomId
  if (roomId === null) return
  lastRoomId = roomId
  if (roomId === persistedRoomId) return
  try {
    await persistence.set(LAST_ROOM_ID_KEY, roomId)
  } catch (error) {
    console.error('Failed to persist local sync room metadata', error)
  }
}

/** Join a WebRTC signaling room for peer-to-peer sync. */
const areRoomOptsEqual = (a?: RoomJoinOptions, b?: RoomJoinOptions): boolean => {
  if (a === b) return true
  const aSig = a?.signaling?.join(',') ?? ''
  const bSig = b?.signaling?.join(',') ?? ''
  const aPass = a?.password ?? ''
  const bPass = b?.password ?? ''
  return aSig === bSig && aPass === bPass && sameIceServers(a?.iceServers, b?.iceServers)
}

/** Check if IndexedDB persistence is initialized and synchronized. */
export const isPersistenceSynced = (): boolean => {
  return currentPersistence?.synced ?? false
}

/**
 * Ensure persistence is initialized and fully synchronized.
 *
 * Returns null for an encrypted workspace, where no plaintext replica is kept.
 */
export const ensurePersistenceReady = async (): Promise<IndexeddbPersistence | null> => {
  await restoreDeviceIdentity()
  if (!currentPersistence) {
    currentPersistence = createPersistence()
  }
  if (currentPersistence === null) return null
  await currentPersistence.whenSynced
  return currentPersistence
}

/**
 * Deletes the plaintext Yjs replica.
 *
 * Called when encryption is enabled: a replica written before the setting
 * existed holds the whole document in the clear. The canonical corpus is the
 * source of truth (ADR 027), so deleting a replica loses no note.
 */
export const purgeSyncReplica = async (): Promise<void> => {
  if (currentPersistence !== null) {
    await currentPersistence.destroy()
    currentPersistence = null
  }
  if (typeof indexedDB === 'undefined') return
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const request = indexedDB.deleteDatabase(SYNC_REPLICA_DB_NAME)
  const timeout = setTimeout(() => {
    reject(new Error('the plaintext Yjs replica could not be deleted before timeout'))
  }, SYNC_REPLICA_DELETE_TIMEOUT_MS)
  const finish = (complete: () => void): void => {
    clearTimeout(timeout)
    complete()
  }
  request.onsuccess = () => finish(resolve)
  request.onerror = () =>
    finish(() => reject(request.error ?? new Error('the plaintext Yjs replica could not be deleted')))
  request.onblocked = () => {
    console.warn('Waiting for other tabs to close the plaintext Yjs replica')
  }
  await promise
  // The next gated replica creation must re-read and re-mirror identity before
  // any surviving in-memory origin stamps can meet a new device ID.
  invalidateDeviceIdentityRecovery()
}

const handleAtRestStorageChange = (event: StorageEvent): void => {
  if (event.key !== AT_REST_ENCRYPTION_FLAG_KEY && event.key !== AT_REST_MIGRATION_KEY) return
  if (!isAtRestEncryptionEnabled()) return
  void purgeSyncReplica().catch((error: unknown) => {
    console.error('Failed to remove the plaintext sync replica after an at-rest change', error)
  })
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', handleAtRestStorageChange)
}

/** Join a WebRTC signaling room for peer-to-peer sync. */
export const joinRoom = (roomId: string, opts?: RoomJoinOptions): RoomProvider => {
  if (currentProvider && currentRoomId === roomId && areRoomOptsEqual(currentOpts, opts)) {
    return currentProvider
  }

  leaveRoom()

  currentRoomId = roomId
  lastRoomId = roomId
  currentOpts = opts
    ? {
        ...opts,
        signaling: opts.signaling ? [...opts.signaling] : undefined,
        iceServers: opts.iceServers ? opts.iceServers.map((server) => ({ ...server, urls: [...server.urls] })) : undefined,
      }
    : undefined

  // Scope reconciliation must finish while the new room ID is active and
  // before y-webrtc can exchange the previously populated document.
  emitRoomJoin(roomId)

  if (currentPersistence) {
    void currentPersistence.set(LAST_ROOM_ID_KEY, roomId).catch((error: unknown) => {
      console.error('Failed to persist local sync room metadata', error)
    })
  } else {
    // If persistence wasn't initialized yet, initialize it in the background
    void initPersistence().catch((error: unknown) => {
      console.error('Failed to initialize persistence during joinRoom', error)
    })
  }

  const doc = getDoc()
  const iceServers = opts?.iceServers ?? []
  currentProvider = new WebrtcProvider(`${ROOM_PREFIX}-${roomId}`, doc, {
    signaling: opts?.signaling
      ? getSignalingServers(opts.signaling.join(','))
      : SIGNALING_SERVERS,
    password: opts?.password,
    // Passing `peerOpts` replaces simple-peer's own ICE configuration, so it is
    // attached only when the user configured servers; the default path stays
    // exactly y-webrtc's (ADR 045, #1052).
    ...(iceServers.length > 0
      ? { peerOpts: { config: { iceServers: toRtcIceServers(iceServers) } } }
      : {}),
  })
  bindCursorAwareness()
  bindPresenceAwareness()
  attachConnectivityListeners()
  return currentProvider
}

/**
 * Recreate the provider for the current room with a fresh peer id.
 *
 * Used after browser connectivity returns and by the explicit Re-sync control
 * when the old provider is disconnected. The room id and password stay in
 * module memory only; neither is persisted or logged.
 */
export const reconnectRoom = (): RoomProvider | null => {
  const roomId = currentRoomId ?? lastRoomId
  if (roomId === null) return null
  const opts = currentOpts
  leaveRoom()
  return joinRoom(roomId, opts)
}

/** Get the active WebRTC provider or null. */
export const getProvider = (): WebrtcProvider | null => {
  return currentProvider
}

/** Active or last joined room identity for durable tombstones while offline. */
export const getCurrentRoomId = (): string | null => currentRoomId ?? lastRoomId

/** Get the awareness instance from the active provider, or null. */
export const getAwareness = (): WebrtcProvider['awareness'] | null => {
  return currentProvider?.awareness ?? null
}

/** Leave the room without destroying the shared document or IndexedDB persistence. */
export const leaveRoom = (): void => {
  unbindCursorAwareness()
  unbindPresenceAwareness()
  detachConnectivityListeners()
  if (currentProvider) {
    currentProvider.destroy()
    currentProvider = null
  }
  currentRoomId = null
  currentOpts = undefined
}
/**
 * Fully destroys the provider, IndexedDB persistence, and document. Product
 * room exits use `leaveRoom`; tests and refused-hydration/host teardown use this.
 */
export const destroy = (): void => {
  leaveRoom()
  currentPersistence?.destroy()
  currentPersistence = null
  currentDoc?.destroy()
  currentDoc = null
  currentSync = null
  lastRoomId = null
}
