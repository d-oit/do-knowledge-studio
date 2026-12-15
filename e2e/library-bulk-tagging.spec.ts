import { test, expect } from '@playwright/test';
import type { ValidatedEntity } from '../src/lib/studio/schema';
import { navClick, viewHeading } from './helpers/navigation';
import { seedStore } from './helpers/store';

/**
 * Library bulk tagging spec (#1342).
 *
 * Seeds 30 entities so the filtered set (30) exceeds the visible page cap
 * (24), which is exactly the case the "apply to all filtered" scope exists
 * for. Selection lives in the store: a scope change (query/filter) clears it,
 * while sorting and layout switches keep it.
 */
const makeEntities = (count: number): ValidatedEntity[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `seed-${i}`,
    name: `Entity ${i}`,
    type: 'note',
    description:
      i === 29
        ? 'Seeded entity 29 with the unique zebra marker word'
        : `Seeded entity ${i} for bulk tagging coverage`,
    content: '',
    tags: ['seed'],
    aliases: [],
    properties: {},
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-06-15T00:00:00Z',
    links: [],
  }));

test.describe('Library bulk tagging', () => {
  test.beforeEach(async ({ page }) => {
    await seedStore(page, { entities: makeEntities(30), claims: [] });
    await page.goto('/');
    await navClick(page, /library/i);
    await expect(viewHeading(page, /library/i)).toBeVisible();
  });

  test('selection mode shows per-row checkboxes and the action bar', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await expect(page.getByRole('button', { name: 'Exit selection' })).toBeVisible();
    await expect(page.getByText('0 selected')).toBeVisible();
    // The visible page caps at 24 cards, each with its own checkbox.
    await expect(page.getByRole('checkbox')).toHaveCount(24);
  });

  test('checkbox and card clicks toggle selection instead of opening', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('checkbox', { name: 'Select Entity 0' }).click();
    await expect(page.getByText('1 selected')).toBeVisible();
    await page.getByRole('heading', { name: 'Entity 1', exact: true }).click();
    await expect(page.getByText('2 selected')).toBeVisible();
    // Exiting the mode clears the selection and removes the checkboxes.
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
  });

  test('select visible picks the page and the preview counts real changes', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await expect(page.getByRole('button', { name: 'All 30 filtered' })).toBeVisible();
    await page.getByRole('button', { name: 'Select visible' }).click();
    await expect(page.getByText('24 selected')).toBeVisible();
    await page.getByLabel('Add tag').fill('bulk-e2e');
    await expect(page.getByText('Will affect 24 records')).toBeVisible();
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#bulk-e2e').first()).toBeVisible();
  });

  test('changing the query clears the selection', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('checkbox', { name: 'Select Entity 0' }).click();
    await expect(page.getByText('1 selected')).toBeVisible();
    await page.getByRole('searchbox', { name: /search library/i }).fill('Entity 2');
    await expect(page.getByText('0 selected')).toBeVisible();
  });

  test('apply to all filtered reaches records beyond the visible page', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('button', { name: 'All 30 filtered' }).click();
    await page.getByLabel('Add tag').fill('all-e2e');
    await expect(page.getByText('Will affect 30 records')).toBeVisible();
    await page.getByRole('button', { name: 'Apply tags' }).click();
    // Entity 29 is on the hidden second page; a query proves it was tagged.
    // A unique word narrows to that record — "Entity 29" itself would match
    // every seeded name through the shared "Entity" term.
    await page.getByRole('searchbox', { name: /search library/i }).fill('zebra');
    // Wait for the query to narrow first: during the deferred-search window
    // the unfiltered grid is still mounted, so the tag text is not unique yet.
    await expect(page.getByRole('heading', { name: 'Entity 29', exact: true })).toBeVisible();
    await expect(page.getByText('#all-e2e')).toBeVisible();
  });

  test('added tags can be removed again through the same bar', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('checkbox', { name: 'Select Entity 0' }).click();
    await page.getByLabel('Add tag').fill('temp-tag');
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#temp-tag').first()).toBeVisible();
    await page.getByRole('button', { name: 'Remove tag' }).click();
    await page.getByLabel('Remove tag').fill('temp-tag');
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#temp-tag')).toHaveCount(0);
  });

  test('a bulk apply is one undo step and redo restores it', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('button', { name: 'Select visible' }).click();
    await page.getByLabel('Add tag').fill('undo-e2e');
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#undo-e2e')).toHaveCount(24);

    // History is shared across views; the Mind Map toolbar owns Undo/Redo.
    await navClick(page, /mind/i);
    await page.getByLabel('Undo').click();
    await navClick(page, /library/i);
    await expect(viewHeading(page, /library/i)).toBeVisible();
    await expect(page.getByText('#undo-e2e')).toHaveCount(0);

    await navClick(page, /mind/i);
    await page.getByLabel('Redo').click();
    await navClick(page, /library/i);
    await expect(viewHeading(page, /library/i)).toBeVisible();
    await expect(page.getByText('#undo-e2e')).toHaveCount(24);
  });

  test('a no-op apply announces no changes and adds no undo step', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('checkbox', { name: 'Select Entity 0' }).click();
    await page.getByLabel('Add tag').fill('noop-e2e');
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#noop-e2e')).toHaveCount(1);

    // Entity 0 already carries "seed"; the case-varied add changes nothing.
    await page.getByLabel('Add tag').fill('SEED');
    await expect(page.getByText('Will affect 0 records')).toBeVisible();
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('No records changed')).toBeVisible();

    // One undo removes the real add above, so the no-op took no history step.
    await navClick(page, /mind/i);
    await page.getByLabel('Undo').click();
    await navClick(page, /library/i);
    await expect(viewHeading(page, /library/i)).toBeVisible();
    await expect(page.getByText('#noop-e2e')).toHaveCount(0);
  });

  test('a Library undo reverts the bulk step and expires after a later edit', async ({ page }) => {
    await page.getByRole('button', { name: 'Select records' }).click();
    await page.getByRole('button', { name: 'Select visible' }).click();
    await page.getByLabel('Add tag').fill('lib-undo-e2e');
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#lib-undo-e2e')).toHaveCount(24);
    await expect(page.getByRole('button', { name: 'Undo tag change' })).toBeVisible();
    await page.getByRole('button', { name: 'Undo tag change' }).click();
    await expect(page.getByText('#lib-undo-e2e')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo tag change' })).toHaveCount(0);

    // A second bulk step offers the shortcut again.
    await page.getByLabel('Add tag').fill('lib-undo-guard');
    await page.getByRole('button', { name: 'Apply tags' }).click();
    await expect(page.getByText('#lib-undo-guard')).toHaveCount(24);
    await expect(page.getByRole('button', { name: 'Undo tag change' })).toBeVisible();

    // Exit selection, make one later edit, then re-enter selection. The bulk
    // step is no longer the history head, so its Undo must not come back.
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('heading', { name: 'Entity 0', exact: true }).click();
    await page.locator('#entity-name').fill('Entity 0 edited');
    await page.getByRole('button', { name: /save|commit/i }).click();
    await navClick(page, /library/i);
    await expect(viewHeading(page, /library/i)).toBeVisible();
    await page.getByRole('button', { name: 'Select records' }).click();
    await expect(page.getByText('#lib-undo-guard')).toHaveCount(24);
    await expect(page.getByRole('button', { name: 'Undo tag change' })).toHaveCount(0);
  });
});
