import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { navClick, waitForAppReady } from './helpers/navigation';
import {
  createEntity,
  expectEntityVisible,
  expectEntityHidden,
} from './helpers/sync';

/**
 * Cross-tab writer lease canary (#1453 PR 5, Plan 285).
 *
 * Two pages in the SAME browser context share the same origin, IndexedDB,
 * localStorage, and Web Locks — exactly the conditions under which #1453
 * data loss occurred. This spec proves the full enforcement chain in a real
 * browser with a real corpus:
 *
 * 1. Tab A enables encryption → unlocks → acquires the writer lease.
 * 2. Tab B opens → sees the lock gate → unlocks with the same passphrase →
 *    is DENIED the lease (tab A holds it) → shows the read-only banner.
 * 3. Tab B's canonical writes are refused; tab A's writes persist.
 * 4. Tab A closes → the Web Lock is released via pagehide.
 * 5. Tab B locks and re-unlocks → acquires the lease → banner clears →
 *    its writes now persist.
 *
 * Verification is UI-based, not raw IndexedDB reads: when encryption is on,
 * the canonical store holds ciphertext, so entity names cannot be read
 * directly. Instead, each persistence assertion forces a lock+unlock cycle
 * (lock clears the in-memory Zustand corpus; unlock rehydrates from the
 * canonical IndexedDB store) and then checks the Library view. An entity
 * that survives lock+unlock was truly persisted; one that disappears
 * existed only in memory and was never written to disk.
 *
 * This is the canary stage of the #1453 delivery lifecycle (Plan 283):
 * unit tests proved the modules; only a real browser can prove the Web
 * Locks coordination, storage events, and write-path gate work together.
 *
 * PBKDF2 at 600,000 iterations makes every unlock slow; timeouts are
 * generous throughout. Note content is never logged — assertions read
 * visible UI text only.
 */

const PASSPHRASE = 'correct horse battery staple';

/** Generous timeout for PBKDF2 key derivation + rehydration. */
const UNLOCK_TIMEOUT_MS = 60_000;
/** Timeout for lease status propagation across tabs. */
const LEASE_TIMEOUT_MS = 15_000;

/** Marker entities — a small but real corpus, not a two-note profile. */
const CORPUS = [
  { name: 'Canary note alpha', content: 'Alpha content from the seed corpus.' },
  { name: 'Canary note beta', content: 'Beta content from the seed corpus.' },
  { name: 'Canary note gamma', content: 'Gamma content from the seed corpus.' },
] as const;

const TAB_A_EDIT = 'Canary edit from tab A';
const TAB_B_EDIT = 'Canary edit from tab B';
const TAB_B_POST_HANDOFF_EDIT = 'Canary edit from tab B after handoff';

/** The blocking unlock screen shown for an encrypted, locked workspace. */
const lockGate = (page: Page) =>
  page.getByRole('dialog', { name: /this workspace is locked/i });

/** Enables encryption from Settings and waits for the unlocked status. */
const enableEncryption = async (page: Page): Promise<void> => {
  await navClick(page, /settings/i);
  await expect(
    page.getByText(
      /At least 16 characters; length alone does not guarantee strength\. Use a unique passphrase of four or more randomly chosen words\./,
    ),
  ).toBeVisible();
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByLabel('Confirm passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Encrypt this workspace' }).click();
  await expect(page.getByText(/On — unlocked for this tab only/)).toBeVisible({
    timeout: UNLOCK_TIMEOUT_MS,
  });
};

/** Unlocks an already-encrypted workspace through the lock gate. */
const unlockWorkspace = async (page: Page): Promise<void> => {
  await expect(lockGate(page)).toBeVisible({ timeout: UNLOCK_TIMEOUT_MS });
  await lockGate(page).getByLabel('Passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Unlock workspace' }).click();
  await expect(lockGate(page)).toBeHidden({ timeout: UNLOCK_TIMEOUT_MS });
};

/** Locks the workspace via the Settings button. */
const lockWorkspace = async (page: Page): Promise<void> => {
  await navClick(page, /settings/i);
  await page.getByRole('button', { name: 'Lock now' }).click();
  await expect(lockGate(page)).toBeVisible({ timeout: UNLOCK_TIMEOUT_MS });
};

/** The writer lease read-only banner (distinct from other role="alert" elements). */
const readOnlyBanner = (page: Page) => page.getByText(/Read-only: another tab is editing/i);

/**
 * Forces a rehydration from the canonical IndexedDB store by locking and
 * re-unlocking the workspace. Lock clears the in-memory Zustand corpus;
 * unlock rehydrates from disk. An entity that survives this cycle was truly
 * persisted; one that disappears existed only in memory.
 *
 * Locking also releases the writer lease (session status leaves 'unlocked');
 * unlocking re-runs lease acquisition. When another tab still holds the
 * lease, the banner reappears after re-unlock — this is asserted separately.
 */
const forceRehydration = async (page: Page): Promise<void> => {
  await lockWorkspace(page);
  await unlockWorkspace(page);
};

test.describe('cross-tab writer lease canary (#1453)', () => {
  test.setTimeout(300_000);

  test('secondary tab is read-only; lease hands off when primary closes', async ({
    browser,
  }) => {
    // Two pages in the SAME context — shared origin, storage, and Web Locks.
    // Separate contexts would be isolated storage partitions where Web Locks
    // cannot coordinate, which would not reproduce the #1453 scenario.
    const context: BrowserContext = await browser.newContext();

    try {
      // --- Phase 1: Tab A seeds a corpus and enables encryption ---
      const pageA = await context.newPage();
      await pageA.goto('/');
      await waitForAppReady(pageA);

      for (const entity of CORPUS) {
        await createEntity(pageA, entity.name, entity.content);
      }

      await enableEncryption(pageA);

      // Tab A unlocked first → holds the writer lease. No banner.
      await expect(readOnlyBanner(pageA)).toBeHidden({ timeout: LEASE_TIMEOUT_MS });

      // --- Phase 2: Tab B opens, unlocks, is denied the lease ---
      const pageB = await context.newPage();
      await pageB.goto('/');
      await waitForAppReady(pageB);

      // Tab B sees the encryption flag (shared localStorage) → lock gate.
      await unlockWorkspace(pageB);

      // Tab B is denied the lease → read-only banner appears.
      await expect(readOnlyBanner(pageB)).toBeVisible({ timeout: LEASE_TIMEOUT_MS });
      // Tab A still holds the lease — no banner.
      await expect(readOnlyBanner(pageA)).toBeHidden({ timeout: LEASE_TIMEOUT_MS });

      // --- Phase 3a: Tab B's writes are refused ---
      // Tab B creates an entity through the UI. The in-memory Zustand store
      // updates optimistically, but the canonical write is refused by the
      // lease guard (guard 5 in canonical-storage-write-guards.ts).
      await createEntity(pageB, TAB_B_EDIT, 'This edit must not persist.');

      // The entity appears in tab B's Library (in-memory optimistic update).
      await expectEntityVisible(pageB, TAB_B_EDIT);

      // Force rehydration from the canonical store. Lock clears the in-memory
      // corpus; unlock reloads from IndexedDB. The refused write never
      // reached disk, so the entity must be gone.
      await forceRehydration(pageB);

      // Tab B is still denied the lease (tab A still holds it).
      await expect(readOnlyBanner(pageB)).toBeVisible({ timeout: LEASE_TIMEOUT_MS });

      // The refused edit did NOT persist — it is gone after rehydration.
      await expectEntityHidden(pageB, TAB_B_EDIT);

      // The seed corpus survived — rehydration worked and the canonical
      // store is intact.
      for (const entity of CORPUS) {
        await expectEntityVisible(pageB, entity.name);
      }

      // --- Phase 3b: Tab A's writes persist ---
      await createEntity(pageA, TAB_A_EDIT, 'This edit must persist.');

      // Force rehydration on tab A to prove the write reached the canonical
      // store (not just the in-memory Zustand state).
      await forceRehydration(pageA);

      // Tab A re-acquired the lease after its own lock+unlock cycle.
      await expect(readOnlyBanner(pageA)).toBeHidden({ timeout: LEASE_TIMEOUT_MS });

      // Tab A's edit survived rehydration — it was truly persisted.
      await expectEntityVisible(pageA, TAB_A_EDIT);

      // Tab B is still denied (tab A re-acquired the lease).
      await expect(readOnlyBanner(pageB)).toBeVisible({ timeout: LEASE_TIMEOUT_MS });

      // --- Phase 4: Tab A closes → Web Lock released via pagehide ---
      await pageA.close();

      // --- Phase 5: Tab B re-unlocks → acquires the lease ---
      await forceRehydration(pageB);

      // Banner clears — tab B now holds the lease.
      await expect(readOnlyBanner(pageB)).toBeHidden({ timeout: LEASE_TIMEOUT_MS });

      // Tab B's writes now persist.
      await createEntity(pageB, TAB_B_POST_HANDOFF_EDIT, 'This edit must persist.');

      // Force rehydration to prove the write reached the canonical store.
      await forceRehydration(pageB);

      // Tab B still holds the lease after re-acquisition.
      await expect(readOnlyBanner(pageB)).toBeHidden({ timeout: LEASE_TIMEOUT_MS });

      // The post-handoff edit survived rehydration — it was truly persisted.
      await expectEntityVisible(pageB, TAB_B_POST_HANDOFF_EDIT);

      // Tab A's earlier edit is still in the corpus (persisted before close).
      await expectEntityVisible(pageB, TAB_A_EDIT);

      // The seed corpus is still intact.
      for (const entity of CORPUS) {
        await expectEntityVisible(pageB, entity.name);
      }
    } finally {
      await context.close();
    }
  });
});
