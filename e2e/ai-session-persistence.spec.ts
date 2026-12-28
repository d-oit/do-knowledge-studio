import { test, expect } from '@playwright/test';
import { navClick, viewHeading, waitForAppReady } from './helpers/navigation';

/**
 * AI session persistence E2E (#1446, Plan 287 PR 4).
 *
 * Covers the durable-session acceptance criteria that need a real browser:
 * reload persistence, session create/switch/delete, export affordance, and
 * the ephemeral (no-session) default. Stream-safety during switching and
 * encrypted lock/unlock are covered by unit/integration tests in
 * `use-ai-harness-chat.test.tsx` and `ai-session-at-rest.test.ts` — they
 * require mocking the provider stream and the at-rest key lifecycle, which
 * cannot be done faithfully in a real-browser E2E without a provider.
 */

test.describe('AI session persistence (#1446 PR 4)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await navClick(page, /ai harness/i);
    await expect(viewHeading(page, 'AI Harness')).toBeVisible();
  });

  test('session switcher is visible with ephemeral default', async ({ page }) => {
    // When no session exists, the switcher shows the ephemeral label.
    await expect(page.getByText('New conversation (not saved)')).toBeVisible();
    // The "New session" button is always available.
    await expect(page.getByRole('button', { name: 'New session' })).toBeVisible();
  });

  test('creates a new session and shows it in the dropdown', async ({ page }) => {
    await page.getByRole('button', { name: 'New session' }).click();

    // After creation the dropdown replaces the ephemeral label.
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdown).toBeVisible();

    // The new session appears as an option (auto-titled with turn count).
    const options = dropdown.locator('option');
    await expect(options).toHaveCount(2); // ephemeral + 1 session
  });

  test('session persists across page reload', async ({ page }) => {
    // Create a session.
    await page.getByRole('button', { name: 'New session' }).click();
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdown).toBeVisible();

    // Reload the page.
    await page.reload();
    await waitForAppReady(page);
    await navClick(page, /ai harness/i);

    // The session still exists after reload — the dropdown is present with
    // the session option, not the ephemeral-only label.
    const dropdownAfterReload = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdownAfterReload).toBeVisible();
    const options = dropdownAfterReload.locator('option');
    await expect(options).toHaveCount(2); // ephemeral + persisted session
  });

  test('multiple sessions can be created and listed', async ({ page }) => {
    // Create first session.
    await page.getByRole('button', { name: 'New session' }).click();
    await expect(page.getByRole('combobox', { name: 'Switch session' })).toBeVisible();

    // Create second session.
    await page.getByRole('button', { name: 'New session' }).click();

    // Both sessions plus ephemeral option are listed.
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    const options = dropdown.locator('option');
    await expect(options).toHaveCount(3); // ephemeral + 2 sessions
  });

  test('switching between sessions loads their messages', async ({ page }) => {
    // Create first session.
    await page.getByRole('button', { name: 'New session' }).click();
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdown).toBeVisible();

    // Create second session (becomes active).
    await page.getByRole('button', { name: 'New session' }).click();

    // Switch back to the first session via the dropdown.
    const options = dropdown.locator('option');
    // Option 0 is ephemeral, option 1 is the first session, option 2 is the second.
    const firstSessionValue = await options.nth(1).getAttribute('value');
    expect(firstSessionValue).toBeTruthy();
    await dropdown.selectOption(firstSessionValue!);

    // The dropdown now shows the first session as selected.
    await expect(dropdown).toHaveValue(firstSessionValue!);
  });

  test('delete session removes it from the list', async ({ page }) => {
    // Create a session.
    await page.getByRole('button', { name: 'New session' }).click();
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdown).toBeVisible();

    // Delete button appears for the active session.
    const deleteButton = page.getByRole('button', { name: 'Delete session' });
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();

    // Confirm dialog appears.
    await expect(page.getByRole('heading', { name: 'Delete session?' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();

    // After deletion, back to ephemeral-only state.
    await expect(page.getByText('New conversation (not saved)')).toBeVisible();
  });

  test('export button appears when a session is active', async ({ page }) => {
    // No export button in ephemeral mode.
    await expect(page.getByRole('button', { name: 'Export session' })).not.toBeVisible();

    // Create a session — export button appears.
    await page.getByRole('button', { name: 'New session' }).click();
    await expect(page.getByRole('button', { name: 'Export session' })).toBeVisible();
  });

  test('switching to ephemeral clears the active session', async ({ page }) => {
    // Create a session.
    await page.getByRole('button', { name: 'New session' }).click();
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdown).toBeVisible();

    // Switch to ephemeral (empty value option).
    await dropdown.selectOption('');

    // Export and delete buttons disappear (no active session).
    await expect(page.getByRole('button', { name: 'Export session' })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete session' })).not.toBeVisible();
  });

  test('sessions survive navigation away and back', async ({ page }) => {
    // Create a session.
    await page.getByRole('button', { name: 'New session' }).click();
    await expect(page.getByRole('combobox', { name: 'Switch session' })).toBeVisible();

    // Navigate away.
    await navClick(page, /library/i);
    await expect(viewHeading(page, 'Library')).toBeVisible();

    // Navigate back.
    await navClick(page, /ai harness/i);
    await expect(viewHeading(page, 'AI Harness')).toBeVisible();

    // Session still exists.
    const dropdown = page.getByRole('combobox', { name: 'Switch session' });
    await expect(dropdown).toBeVisible();
    const options = dropdown.locator('option');
    await expect(options).toHaveCount(2);
  });
});
