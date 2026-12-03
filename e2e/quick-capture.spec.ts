import { expect, test, type Page } from '@playwright/test';
import { navClick, waitForAppReady } from './helpers/navigation';
import { ONBOARDING_COMPLETED_KEY } from '../src/lib/onboarding/tour';

/**
 * Marks onboarding complete before the page loads.
 *
 * waitForAppReady dismisses a visible onboarding gate by pressing Escape —
 * which the quick-capture dialog also handles, discarding the shared payload.
 * Seeding the completion flag keeps that dismissal from ever running here.
 */
const seedOnboardingComplete = async (page: Page): Promise<void> => {
  await page.addInitScript(({ key }) => {
    localStorage.setItem(key, '1');
  }, { key: ONBOARDING_COMPLETED_KEY });
};

/** Asserts the launch query string is gone after the capture screen closes. */
const expectParamsCleared = async (page: Page): Promise<void> => {
  await expect.poll(() => new URL(page.url()).search).toBe('');
};

test.describe('Quick capture share target', () => {
  test('saves a shared payload as an Inbox note and clears the params', async ({ page }) => {
    await seedOnboardingComplete(page);
    await page.goto(
      '/?share=1&title=Share%20target%20capture&text=Shared%20body%20text&url=https%3A%2F%2Fexample.com%2Farticle',
    );
    await waitForAppReady(page);

    const dialog = page.getByRole('dialog', { name: /quick capture/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Share target capture')).toBeVisible();
    await expect(dialog.getByText('Shared body text')).toBeVisible();
    await expect(dialog.getByText('https://example.com/article')).toBeVisible();

    await dialog.getByRole('button', { name: /save to inbox/i }).click();

    await expect(page.getByText('Saved to Inbox')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expectParamsCleared(page);

    await navClick(page, /library/i);
    await expect(page.getByText('Share target capture').first()).toBeVisible();
  });

  test('discard clears the params without saving', async ({ page }) => {
    await seedOnboardingComplete(page);
    await page.goto('/?share=1&title=Discarded%20capture&text=Never%20saved&url=https%3A%2F%2Fexample.com%2Fb');
    await waitForAppReady(page);

    const dialog = page.getByRole('dialog', { name: /quick capture/i });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /discard/i }).click();

    await expect(dialog).toBeHidden();
    await expectParamsCleared(page);

    await navClick(page, /library/i);
    await expect(page.getByText('Discarded capture')).toHaveCount(0);
  });

  test('no capture panel without a payload', async ({ page }) => {
    await page.goto('/?share=1');
    await waitForAppReady(page);

    await expect(page.getByRole('dialog', { name: /quick capture/i })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /recent work/i })).toBeVisible();
  });
});
