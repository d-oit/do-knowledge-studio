import { expect, type Browser, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { navClick, waitForAppReady } from './navigation'

const SYNC_DATABASE_NAME = 'dks-sync'
const SYNC_UPDATES_STORE_NAME = 'updates'
const JOIN_TIMEOUT_MS = 45_000

/** Two distinct origins; separate origins guarantee no BroadcastChannel path. */
export const SYNC_ORIGIN_A = 'http://localhost:3000'
export const SYNC_ORIGIN_B = 'http://127.0.0.1:3000'

/** Persisted Zustand envelope as read from the canonical IndexedDB store. */
export interface CanonicalEnvelope {
  state?: {
    entities?: {
      id: string
      name: string
      content?: string
      tags?: string[]
      links?: { targetId: string; relation: string }[]
    }[]
    claims?: {
      id: string
      entityId: string
      statement: string
      editHistory?: { statement: string; editedAt: string }[]
    }[]
  }
  version?: number
}

/**
 * Read the canonical corpus from IndexedDB.
 *
 * This is the storage boundary E2E must assert against after Issue #1036; the
 * legacy localStorage key is only a migration source.
 */
export const readCanonicalEnvelope = async (page: Page): Promise<CanonicalEnvelope | null> =>
  page.evaluate(async () => {
    if (typeof indexedDB === 'undefined') return null
    // No explicit version: the app owns the schema version (currently 2, after
    // #1060 added the revisions store), and asking for a lower one throws.
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open('dks-canonical')
      request.onsuccess = () => { resolve(request.result) }
      request.onerror = () => { resolve(null) }
      request.onblocked = () => { resolve(null) }
    })
    if (db === null) return null
    try {
      const value = await new Promise<unknown>((resolve) => {
        const transaction = db.transaction('state', 'readonly')
        const request = transaction.objectStore('state').get('studio-corpus')
        request.onsuccess = () => { resolve(request.result) }
        request.onerror = () => { resolve(null) }
      })
      return value as CanonicalEnvelope | null
    } catch (error) {
      // The database exists but has no envelope store yet (nothing written).
      console.warn('readCanonicalEnvelope: canonical store is not readable yet', error)
      return null
    } finally {
      db.close()
    }
  })

/** Read the highest Yjs update key so tests can detect continuing update loops. */
export const readYjsUpdateSequence = async (page: Page): Promise<number> =>
  page.evaluate(async ({ databaseName, updatesStoreName }) => {
    const databaseRequest = indexedDB.open(databaseName, 1)
    const databaseResult = Promise.withResolvers<IDBDatabase>()
    databaseRequest.onsuccess = () => {
      databaseResult.resolve(databaseRequest.result)
    }
    databaseRequest.onerror = () => {
      databaseResult.reject(databaseRequest.error ?? new Error('Failed to open Yjs persistence database'))
    }
    const db = await databaseResult.promise

    try {
      const updatesRequest = db.transaction(updatesStoreName, 'readonly')
        .objectStore(updatesStoreName)
        .getAllKeys()
      const updatesResult = Promise.withResolvers<IDBValidKey[]>()
      updatesRequest.onsuccess = () => {
        updatesResult.resolve(updatesRequest.result)
      }
      updatesRequest.onerror = () => {
        updatesResult.reject(updatesRequest.error ?? new Error('Failed to read Yjs update keys'))
      }
      const keys = await updatesResult.promise
      let largestKey = 0
      for (const key of keys) {
        if (typeof key === 'number' && key > largestKey) largestKey = key
      }
      return largestKey
    } finally {
      db.close()
    }
  }, {
    databaseName: SYNC_DATABASE_NAME,
    updatesStoreName: SYNC_UPDATES_STORE_NAME,
  })

/** Navigate to the Sync view and join a room, optionally with a password. */
export const joinSyncRoom = async (
  page: Page,
  roomId: string,
  password?: string,
): Promise<void> => {
  await waitForAppReady(page)
  await navClick(page, /sync/i)
  await expect(page.getByRole('main').getByRole('heading', { name: 'Sync', exact: true })).toBeVisible()
  await page.getByLabel('Room ID').fill(roomId)
  if (password) {
    await page.getByLabel('Room password').fill(password)
  }
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByRole('button', { name: 'Leave' })).toBeVisible({ timeout: JOIN_TIMEOUT_MS })
  await expect(page.getByText(`Joined room ${roomId}`, { exact: true }).last()).toBeVisible({ timeout: JOIN_TIMEOUT_MS })
}

/** Wait until the provider reports a live peer (not merely room-active). */
export const waitForPeer = async (page: Page): Promise<void> => {
  await expect(page.getByText('Peers connected')).toBeVisible({ timeout: 45_000 })
}

/** Maximum wait for the ICE capability probe to observe a first candidate. */
const ICE_PROBE_TIMEOUT_MS = 5_000

/**
 * Whether this browser can gather any ICE candidate at all (mDNS or host).
 *
 * The independent-peer suite is about data crossing a real WebRTC transport.
 * Some restricted environments (containers whose Chromium cannot enumerate
 * network interfaces) keep `iceGatheringState` at `new` forever: signaling
 * connects, "Peers connected" appears, but no candidate is ever trickled, so
 * no data channel can open and no Yjs update can move. This probe detects
 * that condition before the suite spends minutes timing out on library
 * assertions that transport can never satisfy.
 */
export const probeIceGatherCapability = async (page: Page): Promise<boolean> =>
  page.evaluate(async (probeTimeoutMs) => {
    const pc = new RTCPeerConnection()
    // An offer with no media or data channel has no m-line, so ICE never starts.
    pc.createDataChannel('ice-capability-probe')
    const firstCandidate = new Promise<boolean>((resolve) => {
      pc.onicecandidate = (event) => {
        if (event.candidate) resolve(true)
      }
    })
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    const gathered = await Promise.race([
      firstCandidate,
      new Promise<false>((resolve) => {
        setTimeout(() => {
          resolve(false)
        }, probeTimeoutMs)
      }),
    ])
    pc.close()
    return gathered
  }, ICE_PROBE_TIMEOUT_MS)

/** Skip reason for tests whose assertions require a live WebRTC data channel. */
export const ICE_UNAVAILABLE_SKIP_REASON =
  'cross-origin WebRTC data channels cannot open in this environment: ' +
  'Chromium gathers zero ICE candidates (network interface enumeration is ' +
  'blocked by the platform sandbox), so y-webrtc signaling connects but no ' +
  'Yjs update can cross the transport'

/** Maximum wait for the signaling probe to see both peers discovered. */
const SIGNALING_PROBE_TIMEOUT_MS = 15_000

/** Shared probe password, so the probe exercises the same encrypted-announce path as the suite. */
// Per-run random password: both probe pages share it within the run, and a
// throwaway probe credential is not a secret worth fixing in the source.
const SIGNALING_PROBE_PASSWORD = `probe-${randomUUID()}`

/**
 * Whether two pages on different origins discover each other through the
 * app's configured signaling path at all.
 *
 * The "Peers connected" badge lights from a signaling announce alone —
 * y-webrtc adds the announcing peer to its connection map and emits `peers`
 * before any RTCPeerConnection opens — so this works without ICE and tests
 * exactly the precondition every `waitForPeer` wait depends on. The recorded
 * `waitForPeer` timeouts (Plan 235 closure, GOAL item 6) reproduce only where
 * the two pages never share a signaling endpoint, e.g. Playwright adopted a
 * stale dev server on :3000 that was started without
 * `NEXT_PUBLIC_YJS_SIGNALING_SERVERS`, leaving the app on the default public
 * endpoint while the freshly spawned local server sat idle.
 */
export const probeSignalingExchange = async (browser: Browser): Promise<boolean> => {
  const room = `signaling-probe-${randomUUID()}`
  const openProbePage = async (origin: string) => {
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await page.goto(origin)
      return { context, page }
    } catch (error) {
      await context.close()
      throw error
    }
  }
  let deviceA: Awaited<ReturnType<typeof openProbePage>> | undefined
  let deviceB: Awaited<ReturnType<typeof openProbePage>> | undefined
  try {
    deviceA = await openProbePage(SYNC_ORIGIN_A)
    deviceB = await openProbePage(SYNC_ORIGIN_B)
    // Join failures are product regressions and must fail loudly. Only the
    // peer-badge probes below convert an unreachable signaling path to a skip.
    await joinSyncRoom(deviceA.page, room, SIGNALING_PROBE_PASSWORD)
    await joinSyncRoom(deviceB.page, room, SIGNALING_PROBE_PASSWORD)
    const results = await Promise.allSettled([
      expect(deviceA.page.getByText('Peers connected')).toBeVisible({ timeout: SIGNALING_PROBE_TIMEOUT_MS }),
      expect(deviceB.page.getByText('Peers connected')).toBeVisible({ timeout: SIGNALING_PROBE_TIMEOUT_MS }),
    ])
    return results.every((result) => result.status === 'fulfilled')
  } finally {
    await deviceA?.context.close()
    await deviceB?.context.close()
  }
}

/** Skip reason for tests whose assertions require two peers to discover each other. */
export const SIGNALING_UNREACHABLE_SKIP_REASON =
  'the two cross-origin pages never discover each other through signaling ' +
  '(no "Peers connected" badge within the probe window): the app under test ' +
  'is not reaching a shared signaling endpoint — check for a stale dev ' +
  'server on :3000 adopted without NEXT_PUBLIC_YJS_SIGNALING_SERVERS, or a ' +
  'signaling server that failed to spawn on 127.0.0.1:4444'

/**
 * The markdown textarea.
 *
 * `getByLabel('Editor content')` is ambiguous while the lazy editor suspends:
 * the fallback `div` is labelled "Editor content loading" and matches the
 * substring first. The explicit textarea locator is the actual editable value.
 */
export const editorContent = (page: Page) =>
  page.locator('textarea[aria-label="Editor content"]')

/** Create an entity through the editor and save it. */
export const createEntity = async (page: Page, name: string, content = ''): Promise<void> => {
  await navClick(page, /editor/i)
  await page.getByRole('button', { name: /new|create|add/i }).first().click()
  await page.locator('#entity-name').fill(name)
  if (content !== '') {
    await editorContent(page).fill(content)
  }
  await page.getByRole('button', { name: /save to library|commit changes/i }).click()
  await expect(page.locator('#entity-name')).toHaveValue(name)
}

/** The Library card/row for an entity (grid and list share the visible name). */
const entityCard = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button').filter({ hasText: name }).first()

/** Open an entity from the Library and return to the editor. */
export const openEntity = async (page: Page, name: string): Promise<void> => {
  await navClick(page, /library/i)
  // The Library keeps its previous search query across navigation; narrow to
  // this entity rather than inheriting a filter that hides it.
  await page.getByLabel('Search library').fill(name)
  await entityCard(page, name).click()
  await expect(page.locator('#entity-name')).toHaveValue(name)
}

/** Replace an entity's content and save from the editor. */
export const updateEntityContent = async (page: Page, name: string, content: string): Promise<void> => {
  await openEntity(page, name)
  await editorContent(page).fill(content)
  await page.getByRole('button', { name: /save to library|commit changes/i }).click()
  await expect(editorContent(page)).toHaveValue(content)
}

/** Delete an entity through the graph inspector. */
export const deleteEntityFromGraph = async (page: Page, name: string): Promise<void> => {
  await navClick(page, /graph/i)
  const graph = page.getByRole('img', { name: /knowledge graph/i })
  await graph.getByRole('button').filter({ hasText: name }).first().click()
  const inspector = page.locator('aside').filter({ hasText: 'Inspector' })
  await inspector.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /Delete entity\?/ })
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(inspector.getByText(name, { exact: true })).toHaveCount(0, { timeout: 20_000 })
}

/** Wait for the entity name to appear in the Library. */
export const expectEntityVisible = async (page: Page, name: string): Promise<void> => {
  await navClick(page, /library/i)
  await page.getByLabel('Search library').fill(name)
  await expect(entityCard(page, name)).toBeVisible({ timeout: 30_000 })
}

/** Wait for the entity name to disappear from the Library. */
export const expectEntityHidden = async (page: Page, name: string): Promise<void> => {
  await navClick(page, /library/i)
  await page.getByLabel('Search library').fill(name)
  await expect(entityCard(page, name)).toHaveCount(0, { timeout: 30_000 })
}

/** Verify content by opening the entity in the editor. */
export const expectEntityContent = async (page: Page, name: string, content: string): Promise<void> => {
  await openEntity(page, name)
  await expect(editorContent(page)).toHaveValue(content, { timeout: 30_000 })
}

/** Read entity names from the canonical corpus, sorted for equality checks. */
export const canonicalEntityNames = async (page: Page): Promise<string[]> => {
  const envelope = await readCanonicalEnvelope(page)
  return (envelope?.state?.entities ?? []).map((entity) => entity.name).sort()
}
