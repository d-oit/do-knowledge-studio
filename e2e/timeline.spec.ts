import { test, expect } from '@playwright/test';
import { navClick } from './helpers/navigation';
import { seedStore } from './helpers/store';
import type { ValidatedEntity } from '../src/lib/studio/schema';

/** One note entity: any other type filter then empties the timeline. */
const makeNoteEntity = (): ValidatedEntity => ({
  id: 'seed-note-1',
  name: 'Only Note',
  type: 'note',
  description: 'Seeded for the filtered empty state',
  content: '',
  tags: [],
  aliases: [],
  properties: {},
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
  links: [],
});

test.describe('Timeline view', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('is reachable from the main navigation', async ({ page }) => {
    await navClick(page, /timeline/i);
    // Scoped to the main content area: the topbar shows the same view name.
    const main = page.locator('#main-content');
    await expect(main.getByRole('heading', { name: 'Timeline', exact: true })).toBeVisible();
  });

  test('renders month and day bands from seed data', async ({ page }) => {
    await navClick(page, /timeline/i);
    const main = page.locator('#main-content');

    // Seed entities span at least a month of createdAt dates, so at least one
    // month band (level 2) and one day band (level 3) must render.
    await expect(main.getByRole('heading', { level: 2 }).first()).toBeVisible();
    await expect(main.getByRole('heading', { level: 3 }).first()).toBeVisible();

    // Markers are interactive buttons that open the owning entity in the editor.
    const markers = main.getByRole('button', { name: /^Open .* in editor$/ });
    expect(await markers.count()).toBeGreaterThan(0);
  });

  test('type filter with no matches names the type and offers a clear action (#1339)', async ({ page }) => {
    await seedStore(page, { entities: [makeNoteEntity()], claims: [] });
    await page.goto('/');
    await navClick(page, /timeline/i);
    const main = page.locator('#main-content');

    await main.getByRole('button', { name: 'Projects' }).click();

    // The filtered zero state names the type and moves focus to its stable
    // clear action (#1339); the creation prompt stays reserved for a corpus
    // that is genuinely empty.
    await expect(main.getByText('No Projects entries yet')).toBeVisible();
    const clearButton = main.getByRole('button', { name: 'Clear type filter' });
    await expect(clearButton).toBeVisible();
    await expect(clearButton).toBeFocused();

    // Clearing resets the shared filter, so Library reflects it too.
    await clearButton.click();
    await expect(main.getByRole('button', { name: 'Open Only Note in editor' })).toBeVisible();
  });
});