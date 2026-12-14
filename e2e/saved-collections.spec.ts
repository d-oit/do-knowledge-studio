import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { navClick, waitForAppReady } from './helpers/navigation';
import { freshContextOptions } from './helpers/preview';

const openCollections = async (page: import('@playwright/test').Page) => {
  const toggle = page.getByRole('button', { name: /collections/i });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(page.getByRole('region', { name: 'Saved collections' })).toBeVisible();
};

const row = (page: import('@playwright/test').Page, name: string) =>
  // Scoped to the strip: success toasts are listitems too.
  page.getByRole('region', { name: 'Saved collections' }).getByRole('listitem').filter({ hasText: name });

test.describe('Library saved collections', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await navClick(page, /library/i);
  });

  test('the strip starts collapsed and empty', async ({ page }) => {
    const toggle = page.getByRole('button', { name: /collections/i });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(page.getByText(/No saved collections yet/i)).toBeVisible();
  });

  test('save, apply, rename and delete a collection, surviving a reload', async ({ page }) => {
    await openCollections(page);
    await page.getByRole('button', { name: 'Save current filters' }).click();
    await page.getByLabel('Collection name').fill('Unverified research');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(page, 'Unverified research')).toBeVisible();

    await page.reload();
    await waitForAppReady(page);
    await navClick(page, /library/i);
    await openCollections(page);
    await expect(row(page, 'Unverified research')).toBeVisible();

    // Apply restores the filters the collection was saved with.
    await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
    await expect(page.getByText(/Showing collection "Unverified research"/i)).toBeVisible();

    await page.getByRole('button', { name: 'Rename Unverified research' }).click();
    await page.getByLabel('Collection name').fill('Weekly research');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(page, 'Weekly research')).toBeVisible();

    await page.getByRole('button', { name: 'Delete Weekly research' }).click();
    await expect(row(page, 'Weekly research')).toHaveCount(0);

    await page.reload();
    await waitForAppReady(page);
    await navClick(page, /library/i);
    await openCollections(page);
    await expect(row(page, 'Weekly research')).toHaveCount(0);
  });

  test('a downloaded backup carries the collection into a fresh profile', async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    const directory = await mkdtemp(join(tmpdir(), 'dks-collections-backup-'));
    try {
      await openCollections(page);
      await page.getByRole('button', { name: 'Save current filters' }).click();
      await page.getByLabel('Collection name').fill('Carried collection');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(row(page, 'Carried collection')).toBeVisible();

      const archivePath = join(directory, 'workspace.dksb');
      await navClick(page, /^export/i);
      await page.locator('#backup-passphrase').fill('collections-passphrase');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download backup' }).click(),
      ]);
      await download.saveAs(archivePath);

      const fresh = await browser.newContext(await freshContextOptions('http://localhost:3000'));
      const restored = await fresh.newPage();
      await restored.goto('/');
      await waitForAppReady(restored);
      await navClick(restored, /^export/i);
      await restored
        .locator('input[type=file][accept=".dksb,application/json"]')
        .setInputFiles(archivePath);
      await restored.locator('#backup-restore-passphrase').fill('collections-passphrase');
      await restored
        .locator('section[aria-labelledby="backup-panel-title"]')
        .getByRole('button', { name: 'Preview restore' })
        .last()
        .click();
      const dialog = restored.getByRole('dialog');
      await expect(dialog).toContainText('Restore preview', { timeout: 60_000 });
      await dialog.getByRole('button', { name: 'Replace library' }).click();
      await expect(restored.locator('[data-sonner-toast]').first()).toBeVisible({
        timeout: 60_000,
      });

      await navClick(restored, /library/i);
      await openCollections(restored);
      await expect(row(restored, 'Carried collection')).toBeVisible();
      await fresh.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
