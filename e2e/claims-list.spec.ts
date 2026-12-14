import { test, expect } from '@playwright/test';
import { navClick, waitForAppReady } from './helpers/navigation';
import { seedStore } from './helpers/store';
import type { ValidatedClaim, ValidatedEntity } from '../src/lib/studio/schema';

/** Deterministic two-note corpus with one claim whose owner note is gone. */
const makeEntity = (id: string, name: string): ValidatedEntity => ({
  id,
  name,
  type: 'note',
  description: '',
  content: '',
  tags: [],
  aliases: [],
  properties: {},
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
  links: [],
});

const makeClaim = (
  id: string,
  entityId: string,
  statement: string,
  verification: ValidatedClaim['verification'],
): ValidatedClaim => ({
  id,
  entityId,
  statement,
  confidence: 0.8,
  verification,
  version: 1,
  editHistory: [],
});

const SEED = {
  entities: [makeEntity('e1', 'Alpha Note'), makeEntity('e2', 'Beta Note')],
  claims: [
    makeClaim('c1', 'e1', 'Local-first keeps data local', 'verified'),
    makeClaim('c2', 'e2', 'Cloud sync is cheap', 'unverified'),
    makeClaim('c3', 'deleted-note', 'Orphan claim from a deleted note', 'disputed'),
  ],
};

const main = (page: import('@playwright/test').Page) => page.locator('#main-content');

test.describe('Library claims list (#1343)', () => {
  test.beforeEach(async ({ page }) => {
    await seedStore(page, SEED);
    await page.goto('/');
    await waitForAppReady(page);
  });

  test('the Home Claims card opens a one-row-per-claim list', async ({ page }) => {
    await main(page).getByRole('button', { name: /Claims/ }).click();

    await expect(main(page).getByRole('heading', { name: 'Claims' })).toBeVisible();
    await expect(main(page).getByText('3 claims', { exact: true })).toBeVisible();
    await expect(main(page).getByText(/Local-first keeps data local/)).toBeVisible();
    await expect(main(page).getByText(/Cloud sync is cheap/)).toBeVisible();
    await expect(main(page).getByText(/Orphan claim from a deleted note/)).toBeVisible();
    // Owner note name on the row (scoped: the right panel lists entities too).
    await expect(
      main(page).getByRole('button', { name: /Local-first keeps data local/ }),
    ).toContainText('Alpha Note');
    // A missing owner renders a labeled state, never a blank list row.
    await expect(main(page).getByText('Note deleted')).toBeVisible();
  });

  test('the Home Verified card pre-filters to verified claims', async ({ page }) => {
    await main(page).getByRole('button', { name: /Verified/ }).click();

    await expect(main(page).getByRole('combobox', { name: 'Verification' })).toHaveValue(
      'verified',
    );
    await expect(main(page).getByText('1 claim', { exact: true })).toBeVisible();
    await expect(main(page).getByText(/Local-first keeps data local/)).toBeVisible();
    await expect(main(page).getByText(/Cloud sync is cheap/)).toHaveCount(0);
  });

  test('the statement filter narrows rows and the count follows', async ({ page }) => {
    await main(page).getByRole('button', { name: /Claims/ }).click();
    await main(page).getByLabel('Filter claims by statement').fill('cloud');

    await expect(main(page).getByText('1 claim', { exact: true })).toBeVisible();
    await expect(main(page).getByText(/Cloud sync is cheap/)).toBeVisible();
    await expect(main(page).getByText(/Local-first keeps data local/)).toHaveCount(0);
  });

  test('a row click lands on the exact claim and Back restores filters', async ({ page }) => {
    await main(page).getByRole('button', { name: /Claims/ }).click();
    await main(page).getByLabel('Filter claims by statement').fill('cloud');
    await main(page).getByText(/Cloud sync is cheap/).click();

    // The owning note opens in the editor with the exact claim revealed.
    await expect(page.locator('#entity-name')).toHaveValue('Beta Note');
    const focusedClaimId = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-claim-id') ?? null,
    );
    expect(focusedClaimId).toBe('c2');

    await page.getByRole('button', { name: 'Back to claims list' }).click();
    await expect(main(page).getByRole('heading', { name: 'Claims' })).toBeVisible();
    await expect(main(page).getByLabel('Filter claims by statement')).toHaveValue('cloud');
    await expect(main(page).getByText('1 claim', { exact: true })).toBeVisible();
  });

  test('exiting returns to entity browsing', async ({ page }) => {
    await main(page).getByRole('button', { name: /Claims/ }).click();
    await main(page).getByRole('button', { name: 'All entities' }).click();

    await expect(
      page.getByRole('searchbox', { name: /search library/i }),
    ).toBeVisible();
  });

  test('a timeline claim marker hands off the exact claim', async ({ page }) => {
    await navClick(page, /timeline/i);
    await main(page).getByRole('button', { name: 'Open Local-first keeps data local in editor' }).click();

    await expect(page.locator('#entity-name')).toHaveValue('Alpha Note');
    const focusedClaimId = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-claim-id') ?? null,
    );
    expect(focusedClaimId).toBe('c1');
  });

  test('clicking a claim whose note was deleted toasts instead of opening a blank editor', async ({ page }) => {
    await main(page).getByRole('button', { name: /Claims/ }).click();
    await main(page).getByText(/Orphan claim from a deleted note/).click();

    await expect(
      page.getByText("This claim's note was deleted, so it can't be opened"),
    ).toBeVisible();
    await expect(page.locator('#entity-name')).toHaveCount(0);
  });
});
