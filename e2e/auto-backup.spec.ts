import { expect, test } from '@playwright/test';
import { navClick, waitForAppReady } from './helpers/navigation';
import { LAST_BACKUP_AT_KEY, PROFILE_SINCE_KEY } from '../src/lib/studio/auto-backup';
import { ONBOARDING_COMPLETED_KEY } from '../src/lib/onboarding/tour';

/** Ten days ago, past the 7-day reminder threshold (ADR 059 §6). */
const STALE_BACKUP_AT = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
/** The profile clock must also be past the threshold for the banner to fire. */
const STALE_PROFILE_SINCE = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();

/**
 * Automatic backups (ADR 059, issue #1136).
 *
 * File System Access cannot be driven in Playwright (no real folder picker in
 * a headless context), so these specs cover what the UI can honestly prove:
 * the settings roundtrip, the panel's no-folder state, and the reminder
 * banner's staleness rules. The write/rotate path is proven by unit tests
 * with fake handles.
 */
test.describe('Automatic backups', () => {
  test('settings roundtrip: cadence change survives a reload', async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await navClick(page, /settings/i);

    const schedule = page.getByLabel('Schedule');
    // Missing settings fall back to off (issue #1334); the panel suggests weekly.
    await expect(schedule).toHaveValue('off');
    await expect(page.getByText(/suggested: weekly/i)).toBeVisible();
    await schedule.selectOption('daily');
    await expect(page.getByLabel('Schedule')).toHaveValue('daily');

    await page.reload();
    await waitForAppReady(page);
    await navClick(page, /settings/i);
    await expect(page.getByLabel('Schedule')).toHaveValue('daily');
  });

  test('fresh profile shows the no-folder panel state and no reminder', async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await navClick(page, /settings/i);
    // Chromium shows the unconnected state; WebKit/mobile shows the
    // unsupported-browser copy — both are the honest no-folder states.
    await expect(page.getByText(/no folder connected|cannot write to a chosen folder/i)).toBeVisible();
    // The unencrypted-folder disclosure precedes activation (issue #1334).
    await expect(page.getByText(/written unencrypted/i)).toBeVisible();
    // The reminder banner only targets established profiles (onboarding done
    // in a previous session); waitForAppReady dismissed the tour this run.
    await expect(page.getByRole('status').filter({ hasText: /verified backup/i })).toHaveCount(0);
  });

  test('reminder banner appears for an established profile with a stale backup', async ({ page }) => {
    await page.addInitScript(
      ([onboardingKey, backupKey, staleAt]) => {
        window.localStorage.setItem(onboardingKey, '1');
        window.localStorage.setItem(backupKey, staleAt);
      },
      [ONBOARDING_COMPLETED_KEY, LAST_BACKUP_AT_KEY, STALE_BACKUP_AT] as const,
    );
    await page.addInitScript(
      ([key, since]) => window.localStorage.setItem(key, since),
      [PROFILE_SINCE_KEY, STALE_PROFILE_SINCE] as const,
    );
    await page.goto('/');
    await waitForAppReady(page);
    await expect(page.getByRole('status').filter({ hasText: /verified backup/i }).first()).toBeVisible();

    // Dismissing clears it for the session.
    await page.getByRole('button', { name: /dismiss reminder/i }).click();
    await expect(page.getByRole('status').filter({ hasText: /verified backup/i })).toHaveCount(0);
  });
});
