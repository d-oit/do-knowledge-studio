import { test, expect, type Page } from '@playwright/test';
import { navClick, waitForAppReady } from './helpers/navigation';
import { startGenerationDeployment } from './helpers/generation-deploy';

/**
 * Two-generation PWA upgrades, multi-tab coordination and the readiness privacy
 * inventory (#1493, follow-up to #1457 / Plan 288).
 *
 * These cases exist because the upgrade mechanism was proved only by unit tests
 * over `public/sw.js` source text. A unit test cannot show that a real browser
 * keeps the previous generation's shell while the next waits, that a second tab
 * survives another tab's activation, or that a failed install leaves the old
 * worker truthfully in control. `helpers/generation-deploy.ts` serves two
 * switchable generations of the real worker in front of the real production
 * build, so the browser runs the real install → wait → activate lifecycle.
 *
 * Production build only: the harness needs `public/sw.js` and served build
 * assets, and a development server re-chunks on every request. Run with
 * `pnpm run build && pnpm run test:e2e:offline`.
 */

test.use({ serviceWorkers: 'allow' });

/** How long a worker install/update may take on a loaded CI runner. */
const WORKER_TIMEOUT_MS = 20_000;

/**
 * How long "no reload loop" is observed for after an activation.
 *
 * A loop driven by `controllerchange` fires within a frame or two of the reload
 * that triggered it, so a window this size would catch it many times over.
 */
const NO_LOOP_WINDOW_MS = 2_000;

/** Key the load counter below uses, scoped to the tab. */
const LOAD_COUNTER_KEY = 'dks-e2e-load-count';

/** Copy of the update affordance's user-visible strings. */
const UPDATE_READY_TEXT = /a new version is ready/i;
const UPDATE_ACTION_TEXT = /reload to update/i;

/**
 * Counts document loads in this tab, so "reloaded exactly once" and "reload
 * loop" are distinguishable.
 *
 * `sessionStorage` survives a reload but not a new tab, which is exactly the
 * scope the assertion needs.
 */
const installLoadCounter = async (page: Page): Promise<void> => {
  await page.addInitScript((key: string) => {
    const previous = Number(sessionStorage.getItem(key) ?? '0');
    sessionStorage.setItem(key, String(previous + 1));
  }, LOAD_COUNTER_KEY);
};

/** Reads the load counter; -1 while a navigation has the context torn down. */
const readLoadCount = async (page: Page): Promise<number> =>
  page
    .evaluate((key: string) => Number(sessionStorage.getItem(key) ?? '0'), LOAD_COUNTER_KEY)
    .catch(() => -1);

/** Waits until the page document is controlled by an active worker. */
const waitForWorkerControl = async (page: Page): Promise<void> => {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) return 'unsupported';
          const registration = await navigator.serviceWorker.getRegistration();
          return `${registration?.active?.state ?? 'none'}:${navigator.serviceWorker.controller !== null}`;
        }),
      { timeout: WORKER_TIMEOUT_MS },
    )
    .toBe('activated:true');
};

/** Every cache and the request paths it holds, keyed by cache name. */
const cacheSnapshot = async (page: Page): Promise<Record<string, string[]>> =>
  page.evaluate(async () => {
    const snapshot: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      snapshot[name] = (await cache.keys()).map((request) => new URL(request.url).pathname);
    }
    return snapshot;
  });

/** Every cache entry's URL together with its body text, for privacy auditing. */
const cacheBodies = async (
  page: Page,
): Promise<{ url: string; origin: string; body: string }[]> =>
  page.evaluate(async () => {
    const entries: { url: string; origin: string; body: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        // Only text-like responses can carry corpus text; a binary chunk's
        // bytes are not a place a note body could hide.
        const contentType = response?.headers.get('content-type') ?? '';
        const body = contentType.match(/text|json|javascript/)
          ? await response!.text()
          : '';
        entries.push({ url: request.url, origin: new URL(request.url).origin, body });
      }
    }
    return entries;
  });

/** Asks the page's registration to check for a new worker. */
const requestWorkerUpdate = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
};

/** True once a new worker has installed and is waiting for the user. */
const hasWaitingWorker = async (page: Page): Promise<boolean> =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.waiting !== null && registration?.waiting !== undefined;
  });

/** Waits for the waiting worker the upgrade notice is gated on. */
const waitForWaitingWorker = async (page: Page): Promise<void> => {
  await expect.poll(() => hasWaitingWorker(page), { timeout: WORKER_TIMEOUT_MS }).toBe(true);
};

/** Applies the waiting worker the way a user does: click, then let it activate. */
const applyUpdate = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: UPDATE_ACTION_TEXT }).click();
};

/** Records every worker state this page observes after trigger `.update()`. */
const recordInstallStates = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    const registry = window as unknown as { __dksInstallStates?: string[] };
    registry.__dksInstallStates = [];
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.addEventListener('updatefound', () => {
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        registry.__dksInstallStates?.push(installing.state);
      });
    });
  });
};

/** Reads the worker states recorded by `recordInstallStates`. */
const readInstallStates = async (page: Page): Promise<string[]> =>
  page.evaluate(
    () => (window as unknown as { __dksInstallStates?: string[] }).__dksInstallStates ?? [],
  );

/** Creates one entity through the editor, so it is canonical, not a draft. */
const createEntity = async (page: Page, name: string): Promise<void> => {
  await navClick(page, /editor/i);
  await page.getByRole('button', { name: /new|create|add/i }).first().click();
  const nameInput = page.locator('#entity-name');
  await expect(nameInput).toBeVisible();
  await nameInput.fill(name);
  await page.getByRole('button', { name: /save|commit/i }).click();
  await expect(nameInput).toHaveValue(name);
};

test.describe('PWA two-generation upgrades', () => {
  test('keeps the running generation cached while the next waits, then keeps both', async ({
    page,
  }) => {
    const deployment = await startGenerationDeployment();
    try {
      await installLoadCounter(page);
      await page.goto(deployment.origin);
      await waitForAppReady(page);
      await waitForWorkerControl(page);

      const generationA = deployment.generationA;
      const installed = await cacheSnapshot(page);
      expect(installed[deployment.cacheName(generationA)]).toContain(
        deployment.chunkPath(generationA),
      );

      // A new build is deployed. The worker installs it and then WAITS: nothing
      // about the running page may change until the user accepts.
      deployment.deploy(deployment.generationB);
      await requestWorkerUpdate(page);
      await waitForWaitingWorker(page);
      await expect(page.getByRole('status').filter({ hasText: UPDATE_READY_TEXT })).toBeVisible();

      // The waiting generation's shell really was downloaded before the user
      // accepted — that is the "complete before it can activate" half of the
      // guarantee, and it is why accepting never promotes a partial shell.
      expect(deployment.requests).toContain(deployment.chunkPath(deployment.generationB));

      expect(await readLoadCount(page)).toBe(1);
      const whileWaiting = await cacheSnapshot(page);
      expect(whileWaiting[deployment.cacheName(generationA)]).toContain(
        deployment.chunkPath(generationA),
      );

      // The user accepts: one reload, and both generations stay cached, which
      // is what makes a bad deploy rollback-able without re-downloading.
      await applyUpdate(page);
      await expect.poll(() => readLoadCount(page), { timeout: WORKER_TIMEOUT_MS }).toBe(2);
      await waitForAppReady(page);
      await waitForWorkerControl(page);

      const upgraded = await cacheSnapshot(page);
      expect(upgraded[deployment.cacheName(generationA)]).toContain(
        deployment.chunkPath(generationA),
      );
      expect(upgraded[deployment.cacheName(deployment.generationB)]).toContain(
        deployment.chunkPath(deployment.generationB),
      );

      // The controllerchange reload is one-shot, not a loop.
      await page.waitForTimeout(NO_LOOP_WINDOW_MS);
      expect(await readLoadCount(page)).toBe(2);

      // A third generation shows the rollback window is bounded: the two newest
      // survive, the oldest is pruned.
      const generationC = deployment.deployNext();
      await requestWorkerUpdate(page);
      await waitForWaitingWorker(page);
      await applyUpdate(page);
      await expect.poll(() => readLoadCount(page), { timeout: WORKER_TIMEOUT_MS }).toBe(3);
      await waitForAppReady(page);

      const afterThird = await cacheSnapshot(page);
      expect(afterThird[deployment.cacheName(deployment.generationB)]).toContain(
        deployment.chunkPath(deployment.generationB),
      );
      expect(afterThird[deployment.cacheName(generationC)]).toContain(
        deployment.chunkPath(generationC),
      );
      expect(afterThird[deployment.cacheName(generationA)]).toBeUndefined();
    } finally {
      await deployment.close();
    }
  });

  test('a second tab keeps running its generation instead of reload looping', async ({
    context,
  }) => {
    const deployment = await startGenerationDeployment();
    try {
      const first = await context.newPage();
      const second = await context.newPage();
      await installLoadCounter(first);
      await installLoadCounter(second);

      await first.goto(deployment.origin);
      await waitForAppReady(first);
      await waitForWorkerControl(first);

      await second.goto(deployment.origin);
      await waitForAppReady(second);
      await waitForWorkerControl(second);

      // Canonical data the second tab must not lose across another tab's update.
      const draftName = `Multi-tab survivor ${deployment.generationA}`;
      await createEntity(second, draftName);

      deployment.deploy(deployment.generationB);
      await requestWorkerUpdate(first);
      await waitForWaitingWorker(first);
      // A waiting worker is a property of the shared registration, so every
      // controlled tab is told about it and every tab advertises the update.
      await expect(second.getByRole('status').filter({ hasText: UPDATE_READY_TEXT })).toBeVisible();
      await applyUpdate(first);

      // Activation claims every controlled client, so each tab reloads. Once
      // each — a controllerchange that re-triggered itself would show up as a
      // third load inside the window below.
      await expect.poll(() => readLoadCount(first), { timeout: WORKER_TIMEOUT_MS }).toBe(2);
      await expect.poll(() => readLoadCount(second), { timeout: WORKER_TIMEOUT_MS }).toBe(2);
      await second.waitForTimeout(NO_LOOP_WINDOW_MS);
      expect(await readLoadCount(first)).toBe(2);
      expect(await readLoadCount(second)).toBe(2);

      // Data created in the second tab before the update is still canonical
      // after it, and the tab it landed in is usable.
      await waitForAppReady(second);
      await navClick(second, /library/i);
      await expect(second.getByText(draftName).first()).toBeVisible();
    } finally {
      await deployment.close();
    }
  });

  test('a failed install leaves the old worker in control and announces nothing', async ({
    page,
  }) => {
    const deployment = await startGenerationDeployment();
    try {
      await installLoadCounter(page);
      await page.goto(deployment.origin);
      await waitForAppReady(page);
      await waitForWorkerControl(page);
      const before = await cacheSnapshot(page);

      // A deploy whose precache list contains an unreachable URL: install must
      // fail closed, so the new worker never reaches "waiting".
      deployment.deploy(deployment.generationB);
      deployment.breakInstall(true);
      await recordInstallStates(page);
      await requestWorkerUpdate(page);
      await expect
        .poll(() => readInstallStates(page), { timeout: WORKER_TIMEOUT_MS })
        .toContain('redundant');

      // Truthful UI: nothing is claimed as ready, and the user sees no action
      // that cannot work. The previous generation still controls the page.
      await expect(page.getByRole('button', { name: UPDATE_ACTION_TEXT })).toHaveCount(0);
      expect(await hasWaitingWorker(page)).toBe(false);
      expect(await readLoadCount(page)).toBe(1);
      expect((await cacheSnapshot(page))[deployment.cacheName(deployment.generationA)]).toEqual(
        before[deployment.cacheName(deployment.generationA)],
      );

      // Recoverable: once the deploy is intact, the same update path works.
      deployment.breakInstall(false);
      await requestWorkerUpdate(page);
      await waitForWaitingWorker(page);
      await expect(page.getByRole('status').filter({ hasText: UPDATE_READY_TEXT })).toBeVisible();
      await applyUpdate(page);
      await expect.poll(() => readLoadCount(page), { timeout: WORKER_TIMEOUT_MS }).toBe(2);
      await waitForAppReady(page);
      expect((await cacheSnapshot(page))[deployment.cacheName(deployment.generationB)]).toContain(
        deployment.chunkPath(deployment.generationB),
      );
    } finally {
      await deployment.close();
    }
  });

  test('the precached shell holds no corpus text and no cross-origin entry', async ({ page }) => {
    const deployment = await startGenerationDeployment();
    try {
      await page.goto(deployment.origin);
      await waitForAppReady(page);
      await waitForWorkerControl(page);

      // A note body and name that must never be part of readiness caching.
      const sentinel = `readiness-privacy-sentinel-${deployment.generationA}`;
      await createEntity(page, sentinel);

      const entries = await cacheBodies(page);
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        expect(entry.origin, `cache entry ${entry.url} left the origin`).toBe(deployment.origin);
        expect(new URL(entry.url).pathname.startsWith('/api')).toBe(false);
        expect(entry.body.includes(sentinel)).toBe(false);
      }
    } finally {
      await deployment.close();
    }
  });
});
