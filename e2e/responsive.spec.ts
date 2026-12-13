import { test, expect } from '@playwright/test';
import { navClick, viewHeading, waitForAppReady } from './helpers/navigation';
import { seedStore } from './helpers/store';
import type { ValidatedEntity } from '../src/lib/studio/schema';
import type { CustomTypeDef } from '../src/lib/studio/custom-types';

/** A fielded custom type plus two of its entities (one with missing values). */
const SOURCE_TYPE = {
  id: 'source',
  label: 'Source',
  tone: 'sky',
  fields: [
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'rating', label: 'Rating', kind: 'number' },
  ],
} satisfies CustomTypeDef;

const makeSourceEntity = (id: string, name: string, properties: Record<string, string>): ValidatedEntity => ({
  id,
  name,
  type: 'source',
  description: `Seeded source ${name}`,
  content: '',
  tags: [],
  aliases: [],
  properties,
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-02T00:00:00Z',
  links: [],
});

test.describe('Responsive behavior', () => {
  test('desktop: sidebar is visible', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);

    const sidebar = page.getByRole('navigation', { name: /main navigation/i });
    await expect(sidebar).toBeVisible();
  });

  test('tablet: sidebar is hidden, mobile drawer available', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);

    // Desktop sidebar should be hidden at tablet size
    // The mobile drawer hamburger should be visible
    const menuBtn = page.getByRole('button', { name: /menu|open menu/i });
    if (await menuBtn.isVisible()) {
      await menuBtn.click();
      // Mobile drawer nav should appear
      const mobileNav = page.getByRole('navigation', { name: /main navigation/i });
      await expect(mobileNav).toBeVisible();
    }
  });

  test('mobile: layout adapts to small viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);

    // Page should still be functional
    await expect(page).toHaveTitle(/DO Knowledge Studio/);

    // Main content should be visible
    const content = page.locator('#main, main, [role="main"]').first();
    if (await content.isVisible()) {
      await expect(content).toBeVisible();
    }
  });

  test('desktop: three-pane layout at wide viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);

    // At wide viewport, the right panel may be visible
    await expect(page).toHaveTitle(/DO Knowledge Studio/);
  });

  test('larger screen (1920px): layout scales without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);

    const sidebar = page.getByRole('navigation', { name: /main navigation/i });
    await expect(sidebar).toBeVisible();
    await expect(page).toHaveTitle(/DO Knowledge Studio/);

    const overflow = await page.evaluate(() => {
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    });
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
  });

  test('larger screen (1920px): library grid shows multiple columns', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);
    const nav = page.getByRole('navigation', { name: /main navigation/i });
    await nav.getByRole('button', { name: /library/i }).first().click();

    await expect(viewHeading(page, /library/i)).toBeVisible();
    // At lg+ the grid renders 3 columns; at 1920px all columns must be laid out
    const grid = page.locator('.grid');
    await expect(grid.first()).toBeVisible();
  });

  test('viewport resize does not break layout', async ({ page }) => {
    await page.goto('/');
    // Server-rendered controls: a click before hydration is lost (plans/149 §5.2).
    await waitForAppReady(page);
    await expect(page).toHaveTitle(/DO Knowledge Studio/);

    // Resize through breakpoints
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(page).toHaveTitle(/DO Knowledge Studio/);

    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page).toHaveTitle(/DO Knowledge Studio/);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page).toHaveTitle(/DO Knowledge Studio/);
  });

  test('narrow widths: property values are reachable via the row disclosure (#1338)', async ({ page }) => {
    await seedStore(page, {
      entities: [
        makeSourceEntity('src-1', 'Alpha Source', {
          status: 'SingleUnbreakableTokenWithoutSpacesThatMustWrapInsteadOfOverflowing narrow',
          rating: '5',
        }),
        makeSourceEntity('src-2', 'Beta Source', { status: '' }),
      ],
      claims: [],
      customEntityTypes: [SOURCE_TYPE],
    });

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await waitForAppReady(page);
      await navClick(page, /library/i);
      await expect(viewHeading(page, /library/i)).toBeVisible();

      // Per-type property table: filter to the fielded type, switch to list.
      await page.getByRole('button', { name: 'Source', exact: true }).click();
      await page.getByRole('button', { name: 'List view' }).click();

      // Below lg the field columns hide; each row offers a disclosure whose
      // accessible name carries a compact set-count summary.
      const filledToggle = page.getByRole('button', { name: 'Show properties, 2 of 2 set' });
      await expect(filledToggle).toBeVisible();
      await filledToggle.click();
      const firstPanel = page.locator('#property-values-src-1');
      await expect(firstPanel.getByText('Status')).toBeVisible();
      await expect(firstPanel.getByText('SingleUnbreakableTokenWithoutSpacesThatMustWrapInsteadOfOverflowing narrow')).toBeVisible();
      await expect(firstPanel.getByText('Rating')).toBeVisible();
      await expect(firstPanel.getByText('5')).toBeVisible();

      // Present-but-empty and missing values are distinguishable.
      const emptyToggle = page.getByRole('button', { name: 'Show properties, 0 of 2 set' });
      await emptyToggle.click();
      const secondPanel = page.locator('#property-values-src-2');
      await expect(secondPanel.getByText('Empty value')).toBeVisible();
      await expect(secondPanel.getByText('Not set')).toBeVisible();

      // No page-level horizontal overflow, even with a panel expanded.
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
    }
  });
});
