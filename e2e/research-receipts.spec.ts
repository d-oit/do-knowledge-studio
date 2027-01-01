import { test, expect, type Page } from '@playwright/test';
import { navClick, viewHeading, waitForAppReady } from './helpers/navigation';

/**
 * Research receipts E2E (#1459, Plan 300).
 *
 * Covers the acceptance criteria that need a real browser and a real reload:
 * opt-in review of a saved receipt, the honest per-source statuses, redaction
 * surviving a reload, deletion, the preview-gated draft conversion, and an
 * offline export that cannot refetch. The receipt is seeded directly into the
 * durable-session database because a live research turn would need a provider
 * and a network fetch, which the suite must not depend on.
 *
 * Unit/integration coverage for the parts this spec cannot reach faithfully:
 * `research-receipt.test.ts` (schema, bounds, partial failure, injection,
 * import/export), `research-turn.test.ts` (persist-before-fetch ordering),
 * `research-receipt-repository.test.ts` (reload, cascade, at-rest lock),
 * `research-receipt-panel.test.tsx` (statuses, preview gate, no refetch).
 */

/** Database and store the app keeps durable AI sessions and receipts in. */
const AI_SESSIONS_DB = 'dks-ai-sessions';
const RESEARCH_RECEIPTS_STORE = 'research-receipts';

/** The receipt the spec seeds; mirrors the persisted shape (#1459). */
const seedReceipt = {
  id: 'e2e-receipt-1',
  schemaVersion: 1,
  sessionId: null,
  turnId: 'turn-1',
  provider: 'openrouter',
  query: 'what is a knowledge studio?',
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:02.000Z',
  retainExcerpts: true,
  redacted: false,
  sources: [
    {
      id: 'source-a',
      url: 'https://example.com/article',
      title: 'Example article',
      discoveredAt: '2027-01-01T00:00:00.000Z',
      discoveryProvider: 'prompt-link-extraction',
      status: 'fetched',
      reason: '',
      excerpt: 'A bounded excerpt of the page.',
      excerptRetained: true,
      contextIncluded: true,
      providerDisclosed: true,
    },
    {
      id: 'source-b',
      url: 'https://example.com/missing',
      title: '',
      discoveredAt: '2027-01-01T00:00:00.000Z',
      discoveryProvider: 'prompt-link-extraction',
      status: 'failed',
      reason: 'Jina Reader error 404',
      excerpt: '',
      excerptRetained: false,
      contextIncluded: false,
      providerDisclosed: false,
    },
  ],
};

/** Writes a receipt record straight into the durable-session database. */
const seedReceiptRecord = async (page: Page): Promise<void> => {
  await page.evaluate(
    async ({ dbName, storeName, receipt }) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(dbName, 2);
        open.onupgradeneeded = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: 'id' });
          }
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put({
            id: receipt.id,
            sessionId: receipt.sessionId,
            createdAt: receipt.createdAt,
            updatedAt: receipt.updatedAt,
            body: receipt,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { dbName: AI_SESSIONS_DB, storeName: RESEARCH_RECEIPTS_STORE, receipt: seedReceipt },
  );
};

/** Opens the AI Harness view on a ready app shell. */
const openHarness = async (page: Page): Promise<void> => {
  await navClick(page, /ai harness/i);
  await expect(viewHeading(page, 'AI Harness')).toBeVisible();
};

test.describe('Research receipts (#1459)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await openHarness(page);
  });

  test('shows no receipt panel when no research ran', async ({ page }) => {
    await expect(page.getByRole('region', { name: 'Research receipts' })).toHaveCount(0);
  });

  test('restores a saved receipt after reload with honest per-source statuses', async ({ page }) => {
    await seedReceiptRecord(page);
    await page.reload();
    await waitForAppReady(page);
    await openHarness(page);

    const panel = page.getByRole('region', { name: 'Research receipts' });
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Fetched', { exact: true })).toBeVisible();
    await expect(panel.getByText('Failed', { exact: true })).toBeVisible();
    await expect(panel.getByText('Jina Reader error 404')).toBeVisible();

    // The fetched source was in the prompt; the failed one never is.
    const fetchedRow = panel.locator('li', { hasText: 'https://example.com/article' }).first();
    await expect(fetchedRow.getByText('In the prompt')).toBeVisible();
    const failedRow = panel.locator('li', { hasText: 'https://example.com/missing' }).first();
    await expect(failedRow.getByText('In the prompt')).toHaveCount(0);
    await expect(failedRow.getByText('Sent to the provider')).toHaveCount(0);

    // The source opens as a plain link, never as inline HTML.
    const link = fetchedRow.getByRole('link', { name: /Open source/ });
    await expect(link).toHaveAttribute('href', 'https://example.com/article');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  test('redacts source paths and excerpts, and the redaction survives reload', async ({ page }) => {
    await seedReceiptRecord(page);
    await page.reload();
    await waitForAppReady(page);
    await openHarness(page);

    const panel = page.getByRole('region', { name: 'Research receipts' });
    await expect(panel.getByText('A bounded excerpt of the page.')).toBeVisible();
    await panel.getByRole('button', { name: 'Redact paths and excerpts' }).click();

    await expect(panel.getByText('Redacted')).toBeVisible();
    await expect(panel.getByText('A bounded excerpt of the page.')).toHaveCount(0);
    await expect(panel.getByText('https://example.com/', { exact: true }).first()).toBeVisible();

    await page.reload();
    await waitForAppReady(page);
    await openHarness(page);
    const reloaded = page.getByRole('region', { name: 'Research receipts' });
    await expect(reloaded.getByText('Redacted')).toBeVisible();
    await expect(reloaded.getByText('A bounded excerpt of the page.')).toHaveCount(0);
  });

  test('deletes a saved receipt', async ({ page }) => {
    await seedReceiptRecord(page);
    await page.reload();
    await waitForAppReady(page);
    await openHarness(page);

    const panel = page.getByRole('region', { name: 'Research receipts' });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Delete receipt' }).click();
    await expect(panel).toHaveCount(0);
  });

  test('exports a receipt while offline without refetching', async ({ page, context }) => {
    await seedReceiptRecord(page);
    await page.reload();
    await waitForAppReady(page);
    await openHarness(page);
    await expect(page.getByRole('region', { name: 'Research receipts' })).toBeVisible();

    await context.setOffline(true);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export receipt as JSON' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('e2e-receipt-1.json');
  });

  test('conversion is preview-gated and creates a pending draft note only after approval', async ({
    page,
  }) => {
    await seedReceiptRecord(page);
    await page.reload();
    await waitForAppReady(page);
    await openHarness(page);

    const panel = page.getByRole('region', { name: 'Research receipts' });
    await expect(panel.getByRole('button', { name: 'Save as draft note' })).toHaveCount(0);

    await panel.getByRole('button', { name: 'Preview conversion' }).click();
    await expect(panel.getByText('Preview — nothing has been created yet')).toBeVisible();
    await panel.getByRole('button', { name: 'Save as draft note' }).click();

    // A pending proposal is created; the library note only appears on accept.
    await expect(panel.getByText('Proposals from this receipt')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Accept' })).toBeVisible();
    await panel.getByRole('button', { name: 'Accept' }).click();
    await expect(panel.getByText('Proposal accepted as an unverified item.')).toBeVisible();
    await page.reload();
    await waitForAppReady(page);
    // The accepted proposal became a real library note (undoable), and it
    // persisted with the workspace rather than with the receipt.
    await navClick(page, /library/i);
    await expect(page.getByText('Research: what is a knowledge studio?').first()).toBeVisible();
  });
});
