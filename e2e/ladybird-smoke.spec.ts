import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import {
  buildSessionPayload,
  classifyProbeValue,
  defaultBinaryCandidates,
  isSmokeEnabled,
  selectBinary,
  skipReason,
  APP_READY_PROBE_SCRIPT,
  INDEXEDDB_PROBE_SCRIPT,
  WEBDRIVER_TIMEOUTS_MS,
  WORKER_PROBE_SCRIPT,
} from '../src/lib/testing/ladybird';

/**
 * Ladybird opt-in smoke (Issue #1204, experimental).
 *
 * Raw W3C WebDriver HTTP — Playwright has no Ladybird browser, so the `page`
 * fixture is deliberately unused. Skips cleanly unless `LADYBIRD_SMOKE=1` AND
 * a binary (`LADYBIRD_WEBDRIVER_BIN` or a known build path) or a running
 * service (`LADYBIRD_WEBDRIVER_URL`) is present. Never a CI gate, never a
 * support promise, no app changes to make it pass.
 */

const webdriverRequest = async (
  base: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await res.json()) as { value: unknown };
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
  return payload.value;
};

test.describe('ladybird opt-in smoke', () => {
  test('indexeddb + worker probes through Ladybird WebDriver', async () => {
    const binary = selectBinary(
      process.env.LADYBIRD_WEBDRIVER_BIN,
      defaultBinaryCandidates(),
      (p) => existsSync(p),
    );
    const reason = skipReason({
      enabled: isSmokeEnabled(process.env),
      binary,
      webdriverUrl: process.env.LADYBIRD_WEBDRIVER_URL ?? null,
    });
    test.skip(reason !== null, reason ?? 'opt-in experiment');

    // Spawning lives in scripts/ladybird-smoke.mjs; this wrapper only speaks
    // to an already-running service so the spec itself stays side-effect free.
    const base = process.env.LADYBIRD_WEBDRIVER_URL;
    test.skip(base === undefined, 'LADYBIRD_WEBDRIVER_URL is required for the spec wrapper');

    const session = (await webdriverRequest(base as string, 'POST', '/session', buildSessionPayload())) as {
      sessionId: string;
    };
    const endpoint = `/session/${session.sessionId}`;
    try {
      await webdriverRequest(base as string, 'POST', `${endpoint}/timeouts`, WEBDRIVER_TIMEOUTS_MS);

      const idb = await webdriverRequest(base as string, 'POST', `${endpoint}/execute/sync`, {
        script: INDEXEDDB_PROBE_SCRIPT,
        args: [],
      });
      expect(classifyProbeValue(idb), `indexeddb probe: ${JSON.stringify(idb)}`).not.toBe('engine-defect');

      const worker = await webdriverRequest(base as string, 'POST', `${endpoint}/execute/sync`, {
        script: WORKER_PROBE_SCRIPT,
        args: [],
      });
      expect(classifyProbeValue(worker), `worker probe: ${JSON.stringify(worker)}`).not.toBe('engine-defect');

      const appUrl = process.env.LADYBIRD_APP_URL;
      if (appUrl !== undefined) {
        await webdriverRequest(base as string, 'POST', `${endpoint}/url`, { url: appUrl });
        const ready = await webdriverRequest(base as string, 'POST', `${endpoint}/execute/sync`, {
          script: APP_READY_PROBE_SCRIPT,
          args: [],
        });
        expect(ready, 'app shell did not mount under Ladybird').toBe(true);
      }
    } finally {
      await webdriverRequest(base as string, 'DELETE', endpoint).catch(() => undefined);
    }
  });
});
