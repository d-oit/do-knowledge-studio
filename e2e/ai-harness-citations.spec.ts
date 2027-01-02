import { test, expect, type Page } from '@playwright/test';
import { navClick } from './helpers/navigation';

/**
 * End-to-end answer-with-citations path (#1447).
 *
 * The provider is faked offline: every request to the local Ollama endpoint is
 * answered by this spec, so no model, no network and no credentials are
 * involved. The fake reads the citation tokens out of the *prompt it actually
 * received* — that is the point of the test, because it proves the token the
 * model is told to cite is the token the harness later resolves, and that the
 * resolution points at the record it was retrieved from.
 */

/** Default Ollama endpoint the harness posts to. */
const OLLAMA_CHAT_URL = 'http://localhost:11434/api/chat';
/** Model-list endpoint the settings panel may query. */
const OLLAMA_TAGS_URL = 'http://localhost:11434/api/tags';
/** Source header the context builder writes into the untrusted block. */
const SOURCE_HEADER = /\[(dks:[0-9a-f]{8})\] entity id=(\S+) "([^"]+)"/;
/** A citation token in free text. */
const TOKEN_IN_TEXT = /dks:[0-9a-f]{8}/g;
/** Token the fake invents when the test wants an unresolvable citation. */
const INVENTED_TOKEN = 'dks:deadbeef';

/** NDJSON body the Ollama streaming adapter expects. */
const ndjsonBody = (chunks: readonly string[]): string =>
  `${[
    ...chunks.map((content) => JSON.stringify({ message: { content } })),
    JSON.stringify({ done: true, done_reason: 'stop' }),
  ].join('\n')}\n`;

/** Reads the joined prompt text out of the captured provider request. */
const promptTextOf = (payload: unknown): string => {
  const messages = (payload as { messages?: { content?: string }[] }).messages ?? [];
  return messages.map((message) => message.content ?? '').join('\n');
};

/** Opens the AI Harness and selects the offline, key-free Ollama provider. */
const openHarnessWithFakeProvider = async (page: Page): Promise<void> => {
  await page.goto('/');
  await navClick(page, /ai harness/i);
  await page.getByRole('button', { name: /show settings/i }).click();
  const providerSelect = page.locator('select').first();
  await providerSelect.selectOption('ollama');
  await expect(providerSelect).toHaveValue('ollama');
};

/** Sends one question through the composer. */
const ask = async (page: Page, question: string): Promise<void> => {
  await page.getByPlaceholder(/Ask the AI agent/).fill(question);
  await page.getByRole('button', { name: 'Send' }).click();
};

test.describe('AI answer citations and retrieval evidence', () => {
  // Deterministic interception: a service worker forwarding the provider fetch
  // would bypass the route handler and hit a real (absent) Ollama instance.
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await page.route(OLLAMA_TAGS_URL, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"models":[]}' }),
    );
  });

  test('resolves a cited token to the retrieved source and navigates to it', async ({ page }) => {
    const cited = { token: '', name: '' };

    await page.route(OLLAMA_CHAT_URL, async (route) => {
      const prompt = promptTextOf(route.request().postDataJSON());
      const header = SOURCE_HEADER.exec(prompt);
      if (header === null) throw new Error('prompt carried no source header');
      cited.token = header[1] as string;
      cited.name = header[3] as string;
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: ndjsonBody([`Your library covers "${header[3]}" `, `[${header[1]}].`]),
      });
    });

    await openHarnessWithFakeProvider(page);
    await ask(page, 'Which TRIZ resources are in my library?');

    // The model's token is rendered as navigation, not as text.
    const marker = page.getByRole('button', { name: /Open the retrieved source/ });
    await expect(marker).toBeVisible();
    await expect(page.getByText(cited.token, { exact: true })).toHaveCount(0);

    // The evidence drawer reports retrieved-vs-cited and the source itself.
    const summary = page.locator('summary', { hasText: 'Retrieval evidence' });
    await expect(summary).toContainText(/retrieved · \d+ cited/);
    await expect(summary).toContainText('1 cited');
    await expect(summary).not.toContainText('No local context sent');

    await summary.click();
    await expect(page.getByText(`[${cited.token}]`)).toBeVisible();
    await expect(page.getByText('In prompt').first()).toBeVisible();
    await expect(page.getByText('Cited by model').first()).toBeVisible();
    await expect(page.getByText('Not cited').first()).toBeVisible();

    // Clicking the citation opens the entity it was retrieved from — the
    // resolution is by immutable id, so the editor holds the cited record.
    await marker.click();
    await expect(page.locator('#entity-name')).toBeVisible();
    await expect(page.locator('#entity-name')).toHaveValue(cited.name);
  });

  test('flags an invented citation instead of navigating anywhere', async ({ page }) => {
    await page.route(OLLAMA_CHAT_URL, async (route) => {
      const prompt = promptTextOf(route.request().postDataJSON());
      const carried: string[] = prompt.match(TOKEN_IN_TEXT) ?? [];
      // The invented token must not be one the prompt actually carried.
      expect(carried.includes(INVENTED_TOKEN)).toBe(false);
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: ndjsonBody([`Grounded in your notes `, `[${INVENTED_TOKEN}].`]),
      });
    });

    await openHarnessWithFakeProvider(page);
    await ask(page, 'Which TRIZ resources are in my library?');

    const flagged = page.getByRole('note', { name: `Unsupported citation: ${INVENTED_TOKEN}` });
    await expect(flagged).toBeVisible();
    await expect(flagged).toContainText(INVENTED_TOKEN);
    await expect(flagged).toContainText('Not retrieved this turn');

    // Never silently trusted: no navigation control exists for it.
    await expect(page.getByRole('button', { name: /Open the retrieved source/ })).toHaveCount(0);

    const summary = page.locator('summary', { hasText: 'Retrieval evidence' });
    await expect(summary).toContainText('1 unresolved');

    await summary.click();
    await expect(page.getByText('Unresolved citations')).toBeVisible();
    await expect(page.getByText(/flagged instead of linked/)).toBeVisible();
  });

  test('states that no local context was sent when augmentation is off', async ({ page }) => {
    let promptCarriedToken = true;

    await page.route(OLLAMA_CHAT_URL, async (route) => {
      const prompt = promptTextOf(route.request().postDataJSON());
      promptCarriedToken = TOKEN_IN_TEXT.test(prompt);
      TOKEN_IN_TEXT.lastIndex = 0;
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: ndjsonBody(['Answer produced without local context.']),
      });
    });

    await openHarnessWithFakeProvider(page);
    const augmentSwitch = page.getByRole('switch', { name: 'Augment with local knowledge' });
    await expect(augmentSwitch).toHaveAttribute('aria-checked', 'true');
    await augmentSwitch.click();
    await expect(augmentSwitch).toHaveAttribute('aria-checked', 'false');

    await ask(page, 'Which TRIZ resources are in my library?');

    const summary = page.locator('summary', { hasText: 'Retrieval evidence' });
    await expect(summary).toContainText('No local context sent');
    await expect(summary).not.toContainText('retrieved');

    // Nothing was retrieved, so nothing was sent: no token reached the provider.
    expect(promptCarriedToken).toBe(false);
    await expect(page.getByRole('button', { name: /Open the retrieved source/ })).toHaveCount(0);

    await summary.click();
    await expect(
      page.getByText('This answer was generated without retrieving anything from your library.'),
    ).toBeVisible();
  });
});
