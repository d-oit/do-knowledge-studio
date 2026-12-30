import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { seedStore } from './helpers/store'
import { navClick, waitForAppReady } from './helpers/navigation'
import {
  canonicalEntityNames,
  joinSyncRoom,
  waitForPeer,
  SYNC_ORIGIN_A,
  SYNC_ORIGIN_B,
  probeIceGatherCapability,
  probeSignalingExchange,
  ICE_UNAVAILABLE_SKIP_REASON,
  SIGNALING_UNREACHABLE_SKIP_REASON,
} from './helpers/sync'

/**
 * Sync scope isolation acceptance suite (#1448, Plan 290 PR 4).
 *
 * Proves that the sync scope enforced at the Y.Doc write boundary (PR 2)
 * prevents private entities from entering a peer's room updates.
 *
 * Scope is set through the actual UI (SyncScopePanel radio buttons and
 * entity picker), not by direct store manipulation — this tests the full
 * user-facing path.
 *
 * Two independent Chromium contexts on different origins (localhost vs
 * 127.0.0.1) prove real WebRTC isolation — not the same-origin
 * BroadcastChannel shortcut.
 */

const CONTEXT_OPTIONS = { viewport: { width: 1600, height: 1000 } } as const
const TEST_TIMEOUT_MS = 180_000
const PROPAGATION_TIMEOUT_MS = 60_000

interface Device {
  context: BrowserContext
  page: Page
  origin: string
}

const makeRoomId = (): string => `scope-test-${randomUUID()}`

const makeEntity = (id: string, name: string) => ({
  id,
  name,
  type: 'note' as const,
  description: `${name} description`,
  content: `Content of ${name}`,
  tags: ['scope-test'],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
})

/** Creates a device with a seeded library and navigates to Sync view. */
const makeDevice = async (
  browser: Browser,
  origin: string,
  entities: ReturnType<typeof makeEntity>[],
): Promise<Device> => {
  const context = await browser.newContext(CONTEXT_OPTIONS)
  const page = await context.newPage()
  await seedStore(page, { entities, claims: [] })
  await page.goto(origin)
  await waitForAppReady(page)
  await navClick(page, /sync/i)
  return { context, page, origin }
}

/** Sets the sync scope mode via the SyncScopePanel UI radio buttons. */
const setScopeMode = async (
  page: Page,
  mode: 'Local only' | 'Selected' | 'Everything',
): Promise<void> => {
  const radio = page.getByRole('radio', { name: new RegExp(mode, 'i') })
  await radio.click()
}

/** Selects entities via the SyncScopePanel entity picker UI. */
const selectEntities = async (page: Page, entityNames: string[]): Promise<void> => {
  const pickerToggle = page.getByRole('button', { name: /Choose entities/i })
  // Selecting the mode already opens the picker; only click when it is closed.
  if (await pickerToggle.getAttribute('aria-expanded') !== 'true') {
    await pickerToggle.click()
  }
  await expect(pickerToggle).toHaveAttribute('aria-expanded', 'true')
  for (const name of entityNames) {
    const checkbox = page.getByRole('checkbox', { name: new RegExp(name, 'i') })
    await checkbox.check()
  }
  await pickerToggle.click()
  await expect(pickerToggle).toHaveAttribute('aria-expanded', 'false')
}

test.describe('Sync scope isolation (#1448 PR 4)', () => {
  test.setTimeout(TEST_TIMEOUT_MS)

  test.beforeEach(async ({ browser }) => {
    test.skip(
      test.info().project.name !== 'chromium',
      'Independent-peer WebRTC exchange runs on desktop Chromium only.',
    )
    const icePage = await browser.newPage()
    const iceOk = await probeIceGatherCapability(icePage)
    await icePage.close()
    test.skip(!iceOk, ICE_UNAVAILABLE_SKIP_REASON)
    const signalingOk = await probeSignalingExchange(browser)
    test.skip(!signalingOk, SIGNALING_UNREACHABLE_SKIP_REASON)
  })

  test('local-only scope: private entities never enter peer room', async ({ browser }) => {
    const privateEntity = makeEntity('private-1', 'Private Note')
    const guestEntity = makeEntity('guest-1', 'Guest Note')
    const deviceA = await makeDevice(browser, SYNC_ORIGIN_A, [privateEntity])
    const deviceB = await makeDevice(browser, SYNC_ORIGIN_B, [guestEntity])

    try {
      // Device A sets scope to local-only via UI.
      await setScopeMode(deviceA.page, 'Local only')

      // Both devices join the same room.
      const roomId = makeRoomId()
      await joinSyncRoom(deviceA.page, roomId)
      await joinSyncRoom(deviceB.page, roomId)
      await Promise.all([waitForPeer(deviceA.page), waitForPeer(deviceB.page)])

      // Positive transport control: B's guest entity must reach A. This proves
      // the data channel opened before asserting that A's private entity did
      // not make the reverse trip.
      await expect.poll(
        async () => canonicalEntityNames(deviceA.page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toContain('Guest Note')

      const deviceBNames = await canonicalEntityNames(deviceB.page)
      expect(deviceBNames).toContain('Guest Note')
      expect(deviceBNames).not.toContain('Private Note')
    } finally {
      await deviceA.context.close()
      await deviceB.context.close()
    }
  })

  test('selected scope: only chosen entities are shared', async ({ browser }) => {
    const sharedEntity = makeEntity('shared-1', 'Shared Note')
    const privateEntity = makeEntity('private-2', 'Private Note')
    const deviceA = await makeDevice(browser, SYNC_ORIGIN_A, [sharedEntity, privateEntity])
    const deviceB = await makeDevice(browser, SYNC_ORIGIN_B, [])

    try {
      // Device A selects "Selected" mode and picks only the shared entity.
      await setScopeMode(deviceA.page, 'Selected')
      await selectEntities(deviceA.page, ['Shared Note'])

      // Both devices join the same room.
      const roomId = makeRoomId()
      await joinSyncRoom(deviceA.page, roomId)
      await joinSyncRoom(deviceB.page, roomId)
      await Promise.all([waitForPeer(deviceA.page), waitForPeer(deviceB.page)])

      // The shared entity is the positive transport control. If scope
      // filtering regressed, the private entity would arrive in the same
      // initial merge and fail the negative assertion below.
      await expect.poll(
        async () => canonicalEntityNames(deviceB.page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toContain('Shared Note')

      const deviceBNames = await canonicalEntityNames(deviceB.page)
      expect(deviceBNames).not.toContain('Private Note')
    } finally {
      await deviceA.context.close()
      await deviceB.context.close()
    }
  })

  test('all scope (default): entire library is shared — legacy behavior', async ({ browser }) => {
    const entity1 = makeEntity('all-1', 'Entity One')
    const entity2 = makeEntity('all-2', 'Entity Two')
    const deviceA = await makeDevice(browser, SYNC_ORIGIN_A, [entity1, entity2])
    const deviceB = await makeDevice(browser, SYNC_ORIGIN_B, [])

    try {
      // Device A uses default scope (all) — no UI interaction needed.
      // Verify the "Everything" radio is checked by default.
      const allRadio = deviceA.page.getByRole('radio', { name: /Everything/i })
      await expect(allRadio).toHaveAttribute('aria-checked', 'true')

      // Both devices join the same room.
      const roomId = makeRoomId()
      await joinSyncRoom(deviceA.page, roomId)
      await joinSyncRoom(deviceB.page, roomId)
      await Promise.all([waitForPeer(deviceA.page), waitForPeer(deviceB.page)])

      // Device B sees ALL of device A's entities (legacy behavior).
      await expect.poll(
        async () => canonicalEntityNames(deviceB.page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toEqual(expect.arrayContaining(['Entity One', 'Entity Two']))
    } finally {
      await deviceA.context.close()
      await deviceB.context.close()
    }
  })
})
