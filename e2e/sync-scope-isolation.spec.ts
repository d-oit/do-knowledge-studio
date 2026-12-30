import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { seedStore } from './helpers/store'
import { navClick, waitForAppReady } from './helpers/navigation'
import {
  canonicalEntityNames,
  createEntity,
  updateEntityContent,
  readCanonicalEnvelope,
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
const NEGATIVE_OBSERVATION_WINDOW_MS = 2_000
const CANARY_ENTITY_COUNT = 50
const CANARY_CLAIM_COUNT = 10
const CANARY_TIMESTAMP = '2026-01-01T00:00:00.000Z'
const FINGERPRINT_SCRIPT = join(process.cwd(), 'scripts', 'corpus-fingerprint.mjs')
const IMPORT_INPUT =
  'input[type="file"][accept=".json,application/json,.md,.markdown,text/markdown,.zip,application/zip"]'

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

const canonicalContent = async (page: Page, name: string): Promise<string | undefined> => {
  const envelope = await readCanonicalEnvelope(page)
  return envelope?.state?.entities?.find((entity) => entity.name === name)?.content
}

const observeNegativeWindow = async (page: Page): Promise<void> => {
  // Let already-sent updates finish canonical persistence before sampling absence.
  await page.waitForTimeout(NEGATIVE_OBSERVATION_WINDOW_MS)
}

const buildCanaryCorpus = () => ({
  version: 1,
  exportedAt: CANARY_TIMESTAMP,
  entities: Array.from({ length: CANARY_ENTITY_COUNT }, (_, index) => ({
    id: `canary-entity-${index + 1}`,
    name: `Canary Entity ${index + 1}${index % 10 === 0 ? ' Café' : ''}`,
    type: 'note',
    description: `Canary description ${index + 1}`,
    content: `Canary content ${index + 1}`,
    tags: ['scope-canary'],
    aliases: [],
    properties: {},
    createdAt: CANARY_TIMESTAMP,
    updatedAt: CANARY_TIMESTAMP,
    links: [],
  })),
  claims: Array.from({ length: CANARY_CLAIM_COUNT }, (_, index) => ({
    id: `canary-claim-${index + 1}`,
    entityId: `canary-entity-${index + 1}`,
    statement: `Canary claim ${index + 1}`,
    confidence: 0.9,
    verification: 'verified',
    version: 1,
    editHistory: [{ statement: `Canary previous ${index + 1}`, editedAt: CANARY_TIMESTAMP }],
  })),
})

const corpusFingerprint = (json: string): string => {
  const result = spawnSync(process.execPath, [FINGERPRINT_SCRIPT, '--stdin'], {
    encoding: 'utf8',
    input: json,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`corpus-fingerprint.mjs failed: ${result.stderr || result.stdout}`)
  }
  const digest = result.stdout.trim().split(/\s+/)[0]
  expect(digest).toMatch(/^[0-9a-f]{64}$/)
  return digest
}

const downloadJsonExport = async (page: Page): Promise<string> => {
  await navClick(page, /^export/i)
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /JSON/ }).first().click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  if (stream === null) throw new Error('JSON export download had no readable stream')
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

/** Creates a device with a seeded library and navigates to Sync view. */
const makeDevice = async (
  browser: Browser,
  origin: string,
  entities: ReturnType<typeof makeEntity>[],
): Promise<Device> => {
  const context = await browser.newContext(CONTEXT_OPTIONS)
  try {
    const page = await context.newPage()
    await seedStore(page, { entities, claims: [] })
    await page.goto(origin)
    await waitForAppReady(page)
    await navClick(page, /sync/i)
    return { context, page, origin }
  } catch (error) {
    await context.close()
    throw error
  }
}

const makeDevices = async (
  browser: Browser,
  entitiesA: ReturnType<typeof makeEntity>[],
  entitiesB: ReturnType<typeof makeEntity>[],
): Promise<{ deviceA: Device; deviceB: Device }> => {
  const deviceA = await makeDevice(browser, SYNC_ORIGIN_A, entitiesA)
  try {
    const deviceB = await makeDevice(browser, SYNC_ORIGIN_B, entitiesB)
    return { deviceA, deviceB }
  } catch (error) {
    await deviceA.context.close()
    throw error
  }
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
      'Independent-peer WebRTC acceptance runs only in the dedicated chromium project.',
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
    const prepopulatedPrivateName = 'Prepopulated Private Note'
    const { deviceA, deviceB } = await makeDevices(browser, [privateEntity], [guestEntity])

    try {
      // Populate the live Y.Doc under `all` after the bridge has started, then
      // narrow before joining. Seeded-before-load fixtures miss this bypass.
      await createEntity(deviceA.page, prepopulatedPrivateName, 'written while scope was all')
      await navClick(deviceA.page, /sync/i)
      await setScopeMode(deviceA.page, 'Local only')

      // Both devices join the same room.
      const roomId = makeRoomId()
      await joinSyncRoom(deviceA.page, roomId)
      await joinSyncRoom(deviceB.page, roomId)
      await Promise.all([waitForPeer(deviceA.page), waitForPeer(deviceB.page)])

      // Scope filters the outbound document, never the joiner's own corpus.
      expect(await canonicalEntityNames(deviceA.page)).toEqual(
        expect.arrayContaining(['Private Note', prepopulatedPrivateName]),
      )

      // Positive transport control: B's guest entity must reach A. This proves
      // the data channel opened before asserting that A's private entity did
      // not make the reverse trip.
      await expect.poll(
        async () => canonicalEntityNames(deviceA.page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toContain('Guest Note')

      await observeNegativeWindow(deviceB.page)
      const deviceBNames = await canonicalEntityNames(deviceB.page)
      expect(deviceBNames).not.toContain('Private Note')
      expect(deviceBNames).not.toContain(prepopulatedPrivateName)

      // Exercise the post-join store subscription, not just the join merge.
      // B's subsequent guest update is the positive round-trip control: A must
      // receive it before we assert that A's late private write never reached B.
      const latePrivateName = 'Late Private Note'
      const updatedGuestContent = 'Guest content updated after join'
      await createEntity(deviceA.page, latePrivateName, 'late private content')
      await updateEntityContent(deviceB.page, 'Guest Note', updatedGuestContent)
      await expect.poll(
        async () => canonicalContent(deviceA.page, 'Guest Note'),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toBe(updatedGuestContent)

      await observeNegativeWindow(deviceB.page)
      const namesAfterPostJoinWrites = await canonicalEntityNames(deviceB.page)
      expect(namesAfterPostJoinWrites).not.toContain(latePrivateName)
      expect(namesAfterPostJoinWrites).not.toContain('Private Note')
      expect(namesAfterPostJoinWrites).not.toContain(prepopulatedPrivateName)
    } finally {
      await deviceA.context.close()
      await deviceB.context.close()
    }
  })

  test('selected scope: only chosen entities are shared', async ({ browser }) => {
    const sharedEntity = makeEntity('shared-1', 'Shared Note')
    const privateEntity = makeEntity('private-2', 'Private Note')
    const prepopulatedPrivateName = 'Prepopulated Selected Private Note'
    const { deviceA, deviceB } = await makeDevices(browser, [sharedEntity, privateEntity], [])

    try {
      // Write while still in `all` mode so the selected-scope join must
      // reconcile an already-populated document, not merely filter its input.
      await createEntity(deviceA.page, prepopulatedPrivateName, 'written before selection')
      await navClick(deviceA.page, /sync/i)
      // Device A selects "Selected" mode and picks only the shared entity.
      await setScopeMode(deviceA.page, 'Selected')
      await selectEntities(deviceA.page, ['Shared Note'])

      // Both devices join the same room.
      const roomId = makeRoomId()
      await joinSyncRoom(deviceA.page, roomId)
      await joinSyncRoom(deviceB.page, roomId)
      await Promise.all([waitForPeer(deviceA.page), waitForPeer(deviceB.page)])

      // Selecting an outbound subset must not delete the unselected local copy.
      expect(await canonicalEntityNames(deviceA.page)).toEqual(
        expect.arrayContaining(['Shared Note', 'Private Note', prepopulatedPrivateName]),
      )

      // The shared entity is the positive transport control. If scope
      // filtering regressed, the private entity would arrive in the same
      // initial merge and fail the negative assertion below.
      await expect.poll(
        async () => canonicalEntityNames(deviceB.page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toContain('Shared Note')

      await observeNegativeWindow(deviceB.page)
      const deviceBNames = await canonicalEntityNames(deviceB.page)
      expect(deviceBNames).not.toContain('Private Note')
      expect(deviceBNames).not.toContain(prepopulatedPrivateName)

      // A late out-of-scope create followed by an in-scope update proves the
      // post-join subscription boundary: B must receive the update, but not
      // the private entity written immediately before it.
      const latePrivateName = 'Late Private Note'
      const updatedSharedContent = 'Shared content updated after join'
      await createEntity(deviceA.page, latePrivateName, 'late private content')
      await updateEntityContent(deviceA.page, 'Shared Note', updatedSharedContent)
      await expect.poll(
        async () => canonicalContent(deviceB.page, 'Shared Note'),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toBe(updatedSharedContent)

      await observeNegativeWindow(deviceB.page)
      const namesAfterPostJoinWrites = await canonicalEntityNames(deviceB.page)
      expect(namesAfterPostJoinWrites).not.toContain(latePrivateName)
      expect(namesAfterPostJoinWrites).not.toContain('Private Note')
      expect(namesAfterPostJoinWrites).not.toContain(prepopulatedPrivateName)
    } finally {
      await deviceA.context.close()
      await deviceB.context.close()
    }
  })

  test('all scope (default): entire library is shared — legacy behavior', async ({ browser }) => {
    const entity1 = makeEntity('all-1', 'Entity One')
    const entity2 = makeEntity('all-2', 'Entity Two')
    const { deviceA, deviceB } = await makeDevices(browser, [entity1, entity2], [])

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

      // Legacy mode must also propagate post-join subscription writes.
      await createEntity(deviceA.page, 'Late Entity', 'late entity content')
      await expect.poll(
        async () => canonicalEntityNames(deviceB.page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toContain('Late Entity')
    } finally {
      await deviceA.context.close()
      await deviceB.context.close()
    }
  })

  test('local-only join preserves imported corpus export fingerprints', async ({ browser }) => {
    const context = await browser.newContext(CONTEXT_OPTIONS)
    const page = await context.newPage()
    try {
      await page.goto(SYNC_ORIGIN_A)
      await waitForAppReady(page)
      await navClick(page, /^export/i)
      await page.locator(IMPORT_INPUT).setInputFiles({
        name: 'scope-canary.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(buildCanaryCorpus())),
      })
      await page.getByRole('button', { name: 'Confirm import', exact: true }).click()
      await expect.poll(
        async () => canonicalEntityNames(page),
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toHaveLength(CANARY_ENTITY_COUNT)
      await expect.poll(
        async () => (await readCanonicalEnvelope(page))?.state?.claims?.length ?? 0,
        { timeout: PROPAGATION_TIMEOUT_MS },
      ).toBe(CANARY_CLAIM_COUNT)

      const beforeJson = await downloadJsonExport(page)
      const beforeHash = corpusFingerprint(beforeJson)
      await navClick(page, /sync/i)
      await setScopeMode(page, 'Local only')
      await expect(page.getByRole('radio', { name: /Local only/i })).toHaveAttribute('aria-checked', 'true')
      await joinSyncRoom(page, makeRoomId())
      await expect(page.getByText('Merged 0 entities, 0 claims', { exact: true })).toBeVisible()

      expect(await canonicalEntityNames(page)).toHaveLength(CANARY_ENTITY_COUNT)
      expect((await readCanonicalEnvelope(page))?.state?.claims).toHaveLength(CANARY_CLAIM_COUNT)
      const afterJson = await downloadJsonExport(page)
      const afterHash = corpusFingerprint(afterJson)
      expect(afterHash).toBe(beforeHash)

      await page.reload()
      await waitForAppReady(page)
      const reloadedJson = await downloadJsonExport(page)
      const reloadedHash = corpusFingerprint(reloadedJson)
      expect(reloadedHash).toBe(beforeHash)
      test.info().annotations.push({
        type: 'corpus-canary',
        description: `entities=${CANARY_ENTITY_COUNT} claims=${CANARY_CLAIM_COUNT} bytes=${Buffer.byteLength(beforeJson)} before=${beforeHash} after=${afterHash} reload=${reloadedHash}`,
      })
    } finally {
      await context.close()
    }
  })
})
