import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { navClick, viewHeading, waitForAppReady } from './helpers/navigation';
import { readStoredState } from './helpers/store';

/**
 * View-hash reload with a stored canonical corpus (Plan 272).
 *
 * Before the fix, `startViewHashSync` applied the initial view hash before
 * persist hydration finished. That called `setView` on seed state and queued a
 * seed-state canonical write over the imported IndexedDB corpus, so IndexedDB
 * held 8 seed entities while memory still showed the imported library.
 *
 * This spec imports a distinct corpus through Export, reloads at `#/export`
 * (the stored view hash), and proves both the IndexedDB entities/claims and
 * the exported JSON fingerprint survive.
 */

const ENTITY_COUNT = 10;
const CLAIM_COUNT = 4;
const ENTITY_IDS = Array.from({ length: ENTITY_COUNT }, (_, index) => `view-hash-entity-${index + 1}`);
const CLAIM_IDS = Array.from({ length: CLAIM_COUNT }, (_, index) => `view-hash-claim-${index + 1}`);
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const CORPUS_COUNTS = `${ENTITY_COUNT} entities · ${CLAIM_COUNT} claims · saved to this browser`;
const FINGERPRINT_SCRIPT = join(process.cwd(), 'scripts', 'corpus-fingerprint.mjs');
const IMPORT_INPUT =
  'input[type="file"][accept=".json,application/json,.md,.markdown,text/markdown,.zip,application/zip"]';
/** Holds persist hydration just after the IndexedDB read event fires. */
const HYDRATION_DELAY_MS = 250;

/** Builds a deterministic corpus that cannot be confused with the 8/5 seed. */
const buildFixture = () => ({
  version: 1,
  exportedAt: TIMESTAMP,
  entities: ENTITY_IDS.map((id, index) => ({
    id,
    name: `View Hash Entity ${index + 1}`,
    type: index % 2 === 0 ? 'note' : 'concept',
    description: `Imported entity ${index + 1} kept across a view-hash reload`,
    content: `Stored content for ${id}`,
    tags: ['view-hash-reload'],
    links: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  })),
  claims: CLAIM_IDS.map((id, index) => ({
    id,
    entityId: ENTITY_IDS[index],
    statement: `View-hash reload claim ${index + 1}`,
    confidence: 0.9,
    verification: 'verified',
    version: 1,
    editHistory: [],
  })),
});

/** Fingerprints an export with the same script the shadow checks use. */
const corpusFingerprint = (json: string): string => {
  const result = spawnSync(process.execPath, [FINGERPRINT_SCRIPT, '--stdin'], {
    encoding: 'utf8',
    input: json,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`corpus-fingerprint.mjs failed: ${result.stderr || result.stdout}`);
  }
  const digest = result.stdout.trim().split(/\s+/)[0];
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  return digest;
};

/** Clicks the JSON export card and returns the downloaded JSON text. */
const downloadJsonExport = async (page: Page): Promise<string> => {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /JSON/ }).first().click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  if (stream === null) throw new Error('JSON export download had no readable stream');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

const importFixture = async (page: Page): Promise<void> => {
  await navClick(page, /^export/i);
  await expect(page).toHaveURL(/#\/export$/);
  await expect(viewHeading(page, /export knowledge/i)).toBeVisible();
  await page.locator(IMPORT_INPUT).setInputFiles({
    name: 'view-hash-reload.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildFixture())),
  });
  await page.getByRole('button', { name: 'Confirm import', exact: true }).click();
  // Import switches to Library, so confirm the corpus landed before navigating
  // back to Export to establish the stored view hash.
  await expect(viewHeading(page, /^library$/i)).toBeVisible();
  await expect
    .poll(async () => {
      const stored = await readStoredState(page);
      return {
        entityIds: stored?.entities.map((entity) => entity.id) ?? [],
        claimIds: stored?.claims.map((claim) => claim.id) ?? [],
      };
    })
    .toEqual({ entityIds: [...ENTITY_IDS], claimIds: [...CLAIM_IDS] });
};

/**
 * Delays IndexedDB request success handlers on the next document load.
 *
 * The bug only appears when the shell mounts before persist hydration
 * finishes. A fast local IndexedDB read usually beats the mount effect on a
 * tiny fixture, so hold hydration after the storage read event to exercise the
 * same pre-hydration startup window a slower real browser hits.
 */
const holdHydrationAfterStorageRead = async (page: Page): Promise<void> => {
  await page.addInitScript((delayMs) => {
    const original = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess');
    if (!original?.get || !original.set) return;
    const handlers = new WeakMap<IDBRequest, ((this: IDBRequest, event: Event) => unknown) | null>();
    Object.defineProperty(IDBRequest.prototype, 'onsuccess', {
      configurable: true,
      enumerable: original.enumerable,
      get: function (this: IDBRequest) {
        return handlers.get(this) ?? null;
      },
      set: function (
        this: IDBRequest,
        handler: ((this: IDBRequest, event: Event) => unknown) | null,
      ) {
        handlers.set(this, handler);
        if (handler === null) {
          original.set?.call(this, null);
          return;
        }
        original.set?.call(this, function (this: IDBRequest, event: Event) {
          setTimeout(() => handler.call(this, event), delayMs);
        });
      },
    });
  }, HYDRATION_DELAY_MS);
};

/** Opens Export at its hash and waits until the stored view is persisted. */
const openExportView = async (page: Page): Promise<void> => {
  await navClick(page, /^export/i);
  await expect(page).toHaveURL(/#\/export$/);
  await expect(viewHeading(page, /export knowledge/i)).toBeVisible();
  await expect(page.getByText(CORPUS_COUNTS, { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await readStoredState(page))?.currentView)
    .toBe('export');
};

test.describe('view-hash reload with an imported corpus (Plan 272)', () => {
  test('keeps the IndexedDB corpus and export fingerprint after reloading at a view hash', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await importFixture(page);
    await openExportView(page);

    const storedBefore = await readStoredState(page);
    expect(storedBefore?.entities.map((entity) => entity.id)).toEqual([...ENTITY_IDS]);
    expect(storedBefore?.claims.map((claim) => claim.id)).toEqual([...CLAIM_IDS]);

    const baselineExport = await downloadJsonExport(page);
    const baselinePayload = JSON.parse(baselineExport) as {
      entities: unknown[];
      claims: unknown[];
    };
    expect(baselinePayload.entities).toHaveLength(ENTITY_COUNT);
    expect(baselinePayload.claims).toHaveLength(CLAIM_COUNT);
    const baselineFingerprint = corpusFingerprint(baselineExport);

    // Reload at the stored view hash. The footer only shows the imported counts
    // after persist hydration replaced the seed state in memory.
    await expect(page).toHaveURL(/#\/export$/);
    await holdHydrationAfterStorageRead(page);
    await page.reload();
    await waitForAppReady(page);
    await expect(viewHeading(page, /export knowledge/i)).toBeVisible();
    await expect(page.getByText(CORPUS_COUNTS, { exact: true })).toBeVisible();

    // Let the startup window settle so any queued canonical write has landed
    // before the stored record is read.
    await page.waitForTimeout(250);

    const storedAfter = await readStoredState(page);
    expect(storedAfter?.entities).toHaveLength(ENTITY_COUNT);
    expect(storedAfter?.claims).toHaveLength(CLAIM_COUNT);
    expect(storedAfter?.entities.map((entity) => entity.id)).toEqual([...ENTITY_IDS]);
    expect(storedAfter?.claims.map((claim) => claim.id)).toEqual([...CLAIM_IDS]);
    expect(storedAfter?.entities).toEqual(storedBefore?.entities);
    expect(storedAfter?.claims).toEqual(storedBefore?.claims);
    expect(storedAfter?.currentView).toBe('export');

    const afterExport = await downloadJsonExport(page);
    const afterPayload = JSON.parse(afterExport) as {
      entities: unknown[];
      claims: unknown[];
    };
    expect(afterPayload.entities).toHaveLength(ENTITY_COUNT);
    expect(afterPayload.claims).toHaveLength(CLAIM_COUNT);
    expect(corpusFingerprint(afterExport)).toBe(baselineFingerprint);
  });
});
