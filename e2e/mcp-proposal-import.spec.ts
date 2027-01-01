import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import {
  buildBundleSource,
  buildProposalBatch,
  buildProposalItem,
  type BundleConcept,
} from 'dks-core'
import { createNewEntity } from './helpers/editor'
import { waitForAppReady, navClick } from './helpers/navigation'
import { readStoredState, seedStore } from './helpers/store'

/**
 * Offline import of an MCP proposal batch (#1466).
 *
 * A real browser, a real local file and the real store: choosing a file only
 * previews it, Cancel leaves no trace, Add stores pending proposals without
 * creating canonical data, a reload keeps both the review records and the
 * decisions, accepting writes through the canonical claim/link path, and the
 * file that was read is byte-identical afterwards.
 */

/** Bundle the fixture proposals were produced against. */
const CONCEPTS: BundleConcept[] = [
  {
    id: 'alpha',
    name: 'Alpha',
    type: 'Concept',
    description: 'First concept',
    content: 'Alpha body',
    tags: [],
    trustTier: 'unverified',
    sources: [],
    claims: [],
    relatedIds: [],
  },
  {
    id: 'beta',
    name: 'Beta',
    type: 'Concept',
    description: 'Second concept',
    content: 'Beta body',
    tags: [],
    trustTier: 'unverified',
    sources: [],
    claims: [],
    relatedIds: [],
  },
]

const PROPOSED_AT = '2027-01-01T00:00:00.000Z'

/** The one batch the spec imports: a claim, a link and a new entity. */
const batchJson = (): string =>
  JSON.stringify(
    buildProposalBatch({
      source: buildBundleSource(CONCEPTS, '0.2.1'),
      items: [
        buildProposalItem({
          proposedAt: PROPOSED_AT,
          payload: { kind: 'claim', statement: 'Alpha scales', confidence: 1 },
          source: { conceptId: 'alpha', conceptName: 'Alpha', conceptRevision: 'rev-1' },
          evidence: 'Alpha body',
          model: 'dks-mcp',
        }),
        buildProposalItem({
          proposedAt: PROPOSED_AT,
          payload: {
            kind: 'link',
            sourceConceptId: 'alpha',
            targetConceptId: 'beta',
            targetConceptName: 'Beta',
            relation: 'extends',
          },
          source: { conceptId: 'alpha', conceptName: 'Alpha', conceptRevision: 'rev-1' },
          model: 'dks-mcp',
        }),
        buildProposalItem({
          proposedAt: PROPOSED_AT,
          payload: { kind: 'entity', name: 'Gamma from MCP', entityType: 'concept' },
          model: 'dks-mcp',
        }),
      ],
      createdAt: PROPOSED_AT,
    }),
  )

const entity = (id: string, name: string) => ({
  id,
  name,
  type: 'concept' as const,
  description: `${name} seeded for the import spec`,
  content: '',
  tags: [],
  aliases: [],
  properties: {},
  createdAt: PROPOSED_AT,
  updatedAt: PROPOSED_AT,
  links: [],
})

/** Temp directories holding the batch file; removed after the run. */
const fixtureDirs: string[] = []

/** Writes the batch to a temp file and returns its path. */
const writeBatch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'dks-proposals-'))
  fixtureDirs.push(dir)
  const path = join(dir, 'proposals.json')
  await writeFile(path, batchJson(), 'utf8')
  return path
}

/** The import panel of the synthesis inbox. */
const importRegion = (page: Page) =>
  page.getByRole('region', { name: 'Import proposals from a file' })

/** Navigates to the library and opens one seeded entity in the editor. */
const openEntity = async (page: Page, name: string): Promise<void> => {
  await navClick(page, /library/i)
  await page.getByRole('heading', { name, exact: true }).click()
  await expect(importRegion(page)).toBeVisible()
}

/** Chooses the local batch file in the panel's file input. */
const chooseBatch = async (page: Page, path: string): Promise<void> => {
  await importRegion(page).locator('input[type="file"]').setInputFiles(path)
}

test.describe('MCP proposal import', () => {
  test.afterAll(async () => {
    await Promise.all(fixtureDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  })

  test('previews, cancels, imports offline, survives reload and accepts reviewed items', async ({
    page,
  }) => {
    const path = await writeBatch()
    const bytesBefore = await readFile(path)
    await seedStore(page, {
      entities: [entity('e-alpha', 'Alpha'), entity('e-beta', 'Beta')],
      claims: [],
      proposals: [],
    })
    await page.goto('/')
    await waitForAppReady(page)
    await openEntity(page, 'Alpha')

    // 1. Choosing a file previews it and stores nothing.
    await chooseBatch(page, path)
    await expect(importRegion(page).getByText('Review before importing')).toBeVisible()
    await expect(importRegion(page).getByText('3 to import · 0 already present · 0 refused')).toBeVisible()
    await expect(importRegion(page).getByText(/Source bundle bundle-/)).toBeVisible()
    expect((await readStoredState(page))?.proposals ?? []).toHaveLength(0)

    // 2. Cancel leaves no trace, even after a reload.
    await importRegion(page).getByText('Cancel').click()
    await expect(importRegion(page).getByText('Review before importing')).toHaveCount(0)
    await page.reload()
    await waitForAppReady(page)
    await openEntity(page, 'Alpha')
    await expect(importRegion(page).getByText('No imported proposals yet.')).toBeVisible()
    expect((await readStoredState(page))?.proposals ?? []).toHaveLength(0)

    // 3. The explicit Add stores pending proposals only — nothing canonical.
    await chooseBatch(page, path)
    await importRegion(page).getByText('Add to review inbox').click()
    await expect(importRegion(page).getByText('Review before importing')).toHaveCount(0)
    await expect(importRegion(page).getByText('Alpha scales')).toBeVisible()
    await expect.poll(async () => (await readStoredState(page))?.proposals?.length ?? 0).toBe(3)
    const afterAdd = await readStoredState(page)
    expect(afterAdd?.claims ?? []).toHaveLength(0)
    expect(afterAdd?.entities?.find((record) => record.id === 'e-alpha')?.links ?? []).toHaveLength(0)

    // 4. A reload keeps the review records.
    await page.reload()
    await waitForAppReady(page)
    await openEntity(page, 'Alpha')
    await expect(importRegion(page).getByText('Alpha scales')).toBeVisible()
    await expect(importRegion(page).getByText(/Beta \(extends\)/)).toBeVisible()

    // 5. Accepting the reviewed claim creates one unverified claim.
    await importRegion(page).getByLabel('Accept proposal: Alpha scales').click()
    await expect.poll(async () => (await readStoredState(page))?.claims?.length ?? 0).toBe(1)
    const afterClaim = await readStoredState(page)
    expect(afterClaim?.claims?.[0]).toMatchObject({
      entityId: 'e-alpha',
      statement: 'Alpha scales',
      verification: 'unverified',
    })
    expect(afterClaim?.proposals?.find((proposal) => proposal.kind === 'claim')?.status).toBe(
      'accepted',
    )

    // 6. Accepting the reviewed link writes the canonical entity link.
    await importRegion(page).getByLabel('Accept proposal: Alpha → Beta (extends)').click()
    await expect
      .poll(
        async () =>
          (await readStoredState(page))
            ?.entities?.find((record) => record.id === 'e-alpha')
            ?.links?.length ?? 0,
      )
      .toBe(1)
    expect(
      (await readStoredState(page))?.entities?.find((record) => record.id === 'e-alpha')?.links?.[0],
    ).toMatchObject({ targetId: 'e-beta', relation: 'extends' })

    // 7. Rejecting a reviewed entity proposal records the decision and
    //    creates nothing.
    await importRegion(page).getByLabel('Reject proposal: Gamma from MCP').click()
    await expect(importRegion(page).getByText('Rejected')).toBeVisible()
    expect(
      (await readStoredState(page))?.entities?.some((record) => record.name === 'Gamma from MCP') ?? false,
    ).toBe(false)

    // 8. Re-importing the same batch is idempotent: nothing to import.
    await chooseBatch(page, path)
    await expect(importRegion(page).getByText('0 to import · 3 already present · 0 refused')).toBeVisible()
    await expect(importRegion(page).getByText('Add to review inbox')).toBeDisabled()

    // 9. The file that was read is byte-identical: the import path is read-only.
    expect(await readFile(path)).toEqual(bytesBefore)
  })
})

/** Passphrase used by the encrypted-workspace run. */
const PASSPHRASE = 'correct horse battery staple'

/** The blocking unlock screen shown for an encrypted, locked workspace. */
const lockGate = (page: Page) => page.getByRole('dialog', { name: /this workspace is locked/i })

/** Creates and saves one entity through the editor UI. */
const createEntity = async (page: Page, name: string): Promise<void> => {
  await createNewEntity(page, name)
  await page.getByLabel('Editor content', { exact: true }).fill(`${name} body`)
  await page.getByRole('button', { name: /save|commit/i }).click()
  await expect.poll(async () => (await readStoredState(page))?.entities?.some((record) => record.name === name) ?? false).toBe(true)
}

/** Enables at-rest encryption from Settings and waits for the unlocked status. */
const enableEncryption = async (page: Page): Promise<void> => {
  await navClick(page, /settings/i)
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE)
  await page.getByLabel('Confirm passphrase', { exact: true }).fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Encrypt this workspace' }).click()
  await expect(page.getByText(/On — unlocked for this tab only/)).toBeVisible({ timeout: 45_000 })
}

test.describe('MCP proposal import — encrypted workspace', () => {
  test.afterAll(async () => {
    await Promise.all(fixtureDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  })

  test('keeps imported proposals and their outcome across lock and unlock', async ({ page }) => {
    const path = await writeBatch()
    // UI-created corpus, not a seeded one: an init script would re-write its
    // plaintext envelope on every reload and hijack what the encryption run
    // is meant to observe.
    await page.goto('/')
    await waitForAppReady(page)
    await createEntity(page, 'Alpha')
    await createEntity(page, 'Beta')
    await enableEncryption(page)

    await openEntity(page, 'Alpha')
    await chooseBatch(page, path)
    await importRegion(page).getByText('Add to review inbox').click()
    await expect(importRegion(page).getByText('Alpha scales')).toBeVisible()
    await importRegion(page).getByLabel('Accept proposal: Alpha scales').click()
    // Verified through the UI, not the raw record: once encryption is on, the
    // canonical record is an opaque envelope and `readStoredState` can no
    // longer decode it (that is the point of at-rest encryption).
    await expect(
      page.getByRole('region', { name: 'Claims' }).getByText('Alpha scales'),
    ).toBeVisible()

    await navClick(page, /settings/i)
    await page.getByRole('button', { name: 'Lock now' }).click()
    await expect(lockGate(page)).toBeVisible()
    await page.reload()
    await expect(lockGate(page)).toBeVisible()
    await lockGate(page).getByLabel('Passphrase').fill(PASSPHRASE)
    await page.getByRole('button', { name: 'Unlock workspace' }).click()
    // PBKDF2 runs in the browser, so wait for the gate to actually clear
    // instead of assuming the shell is interactive the moment it is clicked.
    await expect(lockGate(page)).toBeHidden({ timeout: 45_000 })
    await waitForAppReady(page)

    await openEntity(page, 'Alpha')
    await expect(importRegion(page).getByText('Alpha scales')).toBeVisible()
    await expect(importRegion(page).getByText('Accepted')).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Claims' }).getByText('Alpha scales'),
    ).toBeVisible()
  })
})
