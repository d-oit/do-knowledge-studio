import { test, expect, type Page } from '@playwright/test';
import { waitForAppReady, navClick } from './helpers/navigation';

test.use({ serviceWorkers: 'allow' });

/**
 * Resolves once the active service worker controls the page document (if supported).
 */
const waitForServiceWorkerControl = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    try {
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    } catch {
      // SW ready wait timed out or rejected
    }
  });
};

test.describe('PWA CacheStorage Policy & Verification', () => {
  test('does not cache non-GET/HEAD, authenticated, or private requests in CacheStorage', async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await waitForServiceWorkerControl(page);

    // Issue simulated requests through window.fetch to test SW caching policy
    await page.evaluate(async () => {
      // 1. Safe GET same-origin request
      await fetch('/api').catch(() => null);

      // 2. Non-idempotent POST request
      await fetch('/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ test: 'post' }),
      }).catch(() => null);

      // 3. Authenticated request
      await fetch('/api', {
        headers: { Authorization: 'Bearer secret-token' },
      }).catch(() => null);

      // 4. Request with no-store
      await fetch('/api', {
        headers: { 'Cache-Control': 'no-store' },
      }).catch(() => null);

      // 5. Excluded endpoint (e.g. AI provider chat or user credentials)
      await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'hello' }),
      }).catch(() => null);
    });

    // Inspect every CacheStorage container: the app ships no same-origin API
    // routes, so no API response may be stored anywhere.
    const cachedUrls = await page.evaluate(async () => {
      if (!('caches' in window)) return [];
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) urls.push(request.url);
      }
      return urls;
    });

    for (const url of cachedUrls) {
      expect(new URL(url).pathname.startsWith('/api')).toBe(false);
    }
  });

  test('user-visible "Clear offline cache" button purges CacheStorage', async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await waitForServiceWorkerControl(page);

    // Pre-populate a dummy cache entry to test clearing
    await page.evaluate(async () => {
      if ('caches' in window) {
        try {
          const dummyCache = await caches.open('dks-test-dummy');
          await dummyCache.put('/test-dummy-item', new Response('dummy'));
        } catch {
          // Ignore if CacheStorage is restricted
        }
      }
    });

    // Verify dummy cache exists before clear
    const initialKeys = await page.evaluate(async () => {
      return 'caches' in window ? await caches.keys() : [];
    });
    expect(initialKeys).toContain('dks-test-dummy');

    // Navigate to Export view using navClick (viewport-aware) and trigger Clear Offline Cache
    await navClick(page, /export/i);
    await expect(page.getByRole('main').getByRole('heading', { name: /export knowledge/i })).toBeVisible();

    const clearButton = page.getByRole('button', { name: /clear offline cache/i });
    await expect(clearButton).toBeVisible();
    await clearButton.click();

    // Confirm in dialog
    const confirmButton = page.getByRole('dialog').getByRole('button', { name: /clear offline cache/i });
    await expect(confirmButton).toBeVisible();
    await confirmButton.click();

    // Verify all caches were purged
    await expect.poll(async () => {
      return page.evaluate(async () => {
        if (!('caches' in window)) return 0;
        const keys = await caches.keys();
        return keys.length;
      });
    }).toBe(0);
  });

  test('precache cache name is generation-scoped, not the old fixed dks-static-v6', async ({ page }) => {
    // This assertion only holds where a REAL generation exists: `pnpm run build`
    // stamps an epoch-ms generation into the precache manifest, and only then
    // does install succeed. A dev server re-chunks on every request, so the
    // committed manifest's URLs 404 and fail-closed install aborts — the PR 1
    // behavior this increment must preserve (review of increment 1: an earlier
    // version of this test passed in dev only because a missing generation was
    // wrongly treated as "unavailable", flipping dev install from abort to
    // succeed). Run via:
    //   pnpm run build && PLAYWRIGHT_PRODUCTION=1 pnpm exec playwright test e2e/pwa-cache-policy.spec.ts --project=chromium
    test.skip(
      process.env.PLAYWRIGHT_PRODUCTION !== '1',
      'generation-scoped cache name requires a production build manifest (PLAYWRIGHT_PRODUCTION=1)',
    );

    await page.goto('/');
    await waitForAppReady(page);
    await waitForServiceWorkerControl(page);

    // #1457 Plan 288 increment 1: against a real build the manifest carries an
    // epoch-ms generation, install succeeds, and the precache cache is named
    // "dks-static-<generation>" — never the old fixed "dks-static-v6".
    await expect
      .poll(
        async () => {
          return page.evaluate(async () => {
            if (!('caches' in window)) return [];
            return (await caches.keys()).filter((name) => name.startsWith('dks-static-'));
          });
        },
        { timeout: 15000 },
      )
      .not.toEqual([]);

    const staticCacheNames = await page.evaluate(async () => {
      if (!('caches' in window)) return [];
      return (await caches.keys()).filter((name) => name.startsWith('dks-static-'));
    });
    expect(staticCacheNames.length).toBeGreaterThan(0);
    for (const name of staticCacheNames) {
      expect(name).not.toBe('dks-static-v6');
      // A real build stamps an epoch-ms generation, so the suffix is numeric —
      // not the "legacy"/"fallback" defaults used when no generation exists.
      expect(name.slice('dks-static-'.length)).toMatch(/^\d+$/);
    }
  });
});
