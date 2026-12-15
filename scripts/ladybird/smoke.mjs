#!/usr/bin/env node
/**
 * Ladybird opt-in compatibility smoke (Issue #1204).
 *
 * Speaks a small W3C WebDriver subset over HTTP to an already-running Ladybird
 * driver and checks the surfaces the local-first contract depends on: app
 * boot + screenshot, storage APIs, entity persistence across reload, library
 * search, graph SVG, and a JSON export click. Every check records the exact
 * commands it ran, its response previews, and console/runtime errors captured
 * in the page, and ends with a classification:
 * PASS | APP-DEFECT | UNSUPPORTED-API | ENGINE-DEFECT | ALPHA-UNSTABLE.
 *
 * Opt-in only: with LADYBIRD_DRIVER_URL unset this prints one skip line and
 * exits 0. It is not a CI gate, a supported-browser promise, or a Chromium
 * replacement. Driver setup: scripts/ladybird/README.md.
 *
 * The disposable driver session is deleted at the end, and the app is only
 * ever driven against the dev server's seed workspace — never real user data.
 *
 * Transport: node:http with the literal hostname '127.0.0.1' (port taken from
 * a validated loopback URL) and an allowlisted path set, not a dynamic-URL
 * fetch. The dynamic form was flagged by Codacy's node-ssrf engine in the
 * superseded runner (plans/235); this shape is the repo-proven hardening.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';

import {
  CLICK_NAV_SCRIPT,
  CREATE_ENTITY_SCRIPT,
  DISMISS_ONBOARDING_SCRIPT,
  EXPORT_JSON_SCRIPT,
  FIND_ENTITY_SCRIPT,
  GRAPH_SVG_SCRIPT,
  INSTALL_HOOKS_SCRIPT,
  LIBRARY_SEARCH_SCRIPT,
  READ_ERRORS_SCRIPT,
  ROW_COUNT_SCRIPT,
  STORAGE_APIS_SCRIPT,
  WAIT_APP_READY_SCRIPT,
  WAIT_CANONICAL_SCRIPT,
} from './probes.mjs';

const DRIVER_URL_ENV = 'LADYBIRD_DRIVER_URL';
const APP_URL_ENV = 'LADYBIRD_APP_URL';
const DEFAULT_APP_URL = 'http://127.0.0.1:3000';

/** W3C session payload the Ladybird WebDriver doc creates a headless session with. */
const SESSION_PAYLOAD = { capabilities: { alwaysMatch: { 'ladybird:headless': true } } };
/** Page-load + script timeouts (ms) — generous: the alpha is slow, not broken. */
const TIMEOUTS_PAYLOAD = { pageLoad: 30_000, script: 30_000 };

const REQUEST_TIMEOUT_MS = 45_000;
/** Below this a "screenshot" is more likely an error page than the app. */
const SCREENSHOT_MIN_BYTES = 1_000;

const RESULTS_DIR = 'test-results/ladybird';
const RESULTS_JSON = 'test-results/ladybird/results.json';
const SCREENSHOT_FILE = 'test-results/ladybird/first-boot.png';

const ENTITY_NAME_PREFIX = 'Ladybird Smoke Entity ';
const VERDICT = {
  PASS: 'PASS',
  APP_DEFECT: 'APP-DEFECT',
  UNSUPPORTED_API: 'UNSUPPORTED-API',
  ENGINE_DEFECT: 'ENGINE-DEFECT',
  ALPHA_UNSTABLE: 'ALPHA-UNSTABLE',
};

/** Verdicts that fail the suite; UNSUPPORTED-API is a recorded gap, not a failure. */
const FAILURE_VERDICTS = [VERDICT.APP_DEFECT, VERDICT.ENGINE_DEFECT, VERDICT.ALPHA_UNSTABLE];

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
/** Only the WebDriver status/session surface this script drives. */
const DRIVER_PATH_RE =
  /^\/status$|^\/session$|^\/session\/[A-Za-z0-9-]+$|^\/session\/[A-Za-z0-9-]+\/(timeouts|url|execute\/sync|execute\/async|screenshot)$/;

const USAGE =
  'usage: node scripts/ladybird/smoke.mjs\n' +
  '\nOpt-in Ladybird compatibility smoke (Issue #1204). Skips with exit 0 when\n' +
  `${DRIVER_URL_ENV} is unset. See scripts/ladybird/README.md for driver setup.`;

// ── URL + transport hardening ────────────────────────────────────────────────

const parseLoopbackUrl = (raw, flag) => {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${flag} is not a valid URL: ${raw}`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`${flag} must use http: ${raw}`);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(`${flag} must stay on loopback (got ${parsed.hostname})`);
  }
  const port = Number(parsed.port || '80');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${flag} must carry a port 1-65535: ${raw}`);
  }
  return { port, href: parsed.toString() };
};

const previewOf = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === undefined) return 'undefined';
  return text.length > 200 ? `${text.slice(0, 64)}… (${text.length} chars)` : text;
};

const requestJson = (port, method, path, body) =>
  new Promise((resolve, reject) => {
    if (!DRIVER_PATH_RE.test(path)) {
      reject(new Error(`refusing unexpected driver path: ${path}`));
      return;
    }
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        // Literal loopback hostname: the sink cannot address a remote host.
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        let text = '';
        res.on('data', (chunk) => {
          text += String(chunk);
        });
        res.on('end', () => {
          let payload = null;
          try {
            payload = text.length === 0 ? null : JSON.parse(text);
          } catch (error) {
            reject(new Error(`${method} ${path}: invalid JSON: ${String(error.message).slice(0, 120)}`));
            return;
          }
          const value = payload !== null && typeof payload === 'object' && 'value' in payload ? payload.value : payload;
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`${method} ${path}: HTTP ${res.statusCode}: ${previewOf(value)}`));
            return;
          }
          resolve(value);
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`${method} ${path}: timed out after ${REQUEST_TIMEOUT_MS}ms`));
    });
    req.on('error', reject);
    if (data === undefined) req.end();
    else req.end(data);
  });

const classifyDriverError = (error) => {
  const message = String(error && error.message ? error.message : error);
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENOTFOUND|socket hang up|timed out/i.test(message)) {
    return VERDICT.ALPHA_UNSTABLE;
  }
  if (/unknown command|not implemented|unsupported|not supported|unknown method/i.test(message)) {
    return VERDICT.UNSUPPORTED_API;
  }
  if (/no such window|stale element|invalid session|session deleted|crashed|discarded/i.test(message)) {
    return VERDICT.ALPHA_UNSTABLE;
  }
  return VERDICT.ENGINE_DEFECT;
};


// ── Suite ────────────────────────────────────────────────────────────────────

/** One recorded check: classification, detail, data, its own command slice. */
const buildRecorder = () => {
  const results = [];
  const trace = [];
  return {
    results,
    trace,
    record(id, classification, detail, from, data) {
      results.push({
        id,
        classification,
        detail: String(detail).slice(0, 600),
        commands: trace.slice(from).map((entry) => `${entry.method} ${entry.path} -> ${entry.status} (${entry.ms}ms)`),
        ...(data === undefined ? {} : { data }),
      });
    },
  };
};

const createClient = (port, recorder) => {
  const call = async (method, path, body) => {
    const startedAt = Date.now();
    const entry = { method, path, status: 'ok', ms: 0, preview: '' };
    recorder.trace.push(entry);
    try {
      const value = await requestJson(port, method, path, body);
      entry.ms = Date.now() - startedAt;
      entry.preview = previewOf(value);
      return value;
    } catch (error) {
      entry.status = 'error';
      entry.ms = Date.now() - startedAt;
      entry.preview = String(error && error.message ? error.message : error).slice(0, 200);
      throw error;
    }
  };
  return call;
};

/** Runs one check: body() returns the outcome object; driver errors and
 * console deltas are folded into the record. */
const runCheck = async (call, recorder, id, falseVerdict, sessionId, body) => {
  const from = recorder.trace.length;
  let outcome = null;
  let thrown = null;
  try {
    outcome = await body(call, sessionId);
  } catch (error) {
    thrown = error;
  }
  let consoleErrors = [];
  if (sessionId !== null) {
    try {
      const delta = await call('POST', `/session/${sessionId}/execute/sync`, { script: READ_ERRORS_SCRIPT, args: [] });
      consoleErrors = [...((delta && delta.errors) || []), ...((delta && delta.consoleErrors) || [])].slice(0, 10);
    } catch {
      // Session already unusable — the check above has its own classification.
    }
  }
  const classification = thrown !== null
    ? classifyDriverError(thrown)
    : outcome && outcome.ok
      ? VERDICT.PASS
      : (outcome && outcome.verdict) || falseVerdict;
  const detail = thrown !== null
    ? String(thrown && thrown.message ? thrown.message : thrown)
    : (outcome && outcome.reason) || previewOf(outcome);
  recorder.record(id, classification, detail, from, {
    ...(consoleErrors.length > 0 ? { consoleErrors } : {}),
    ...(outcome ? { outcome } : {}),
  });
  return classification;
};

const execute = (call, sessionId, script, args = []) =>
  call('POST', `/session/${sessionId}/execute/async`, { script, args });

const executeSync = (call, sessionId, script, args = []) =>
  call('POST', `/session/${sessionId}/execute/sync`, { script, args });

const main = async (env) => {
  // Codacy's object-injection rule rejects variable-key member access on a
  // plain object, so the settings are read through a Map instead.
  const settings = new Map(Object.entries(env));
  if (settings.get(DRIVER_URL_ENV) === undefined || settings.get(DRIVER_URL_ENV) === '') {
    console.log('skipped: Ladybird driver not configured (set LADYBIRD_DRIVER_URL)');
    return 0;
  }
  let driverPort = null;
  let appUrl = DEFAULT_APP_URL;
  try {
    driverPort = parseLoopbackUrl(settings.get(DRIVER_URL_ENV), DRIVER_URL_ENV).port;
    appUrl = parseLoopbackUrl(settings.get(APP_URL_ENV) || DEFAULT_APP_URL, APP_URL_ENV).href;
  } catch (error) {
    console.error(`ladybird-smoke: ${error.message}`);
    return 1;
  }

  const recorder = buildRecorder();
  const call = createClient(driverPort, recorder);
  let sessionId = null;
  let appReady = false;

  const recordAllSkipped = (cause) => {
    for (const id of ['storage-apis', 'entity-persistence', 'library-search', 'graph-svg', 'export-json']) {
      recorder.record(id, VERDICT.ALPHA_UNSTABLE, `not run: ${cause}`, recorder.trace.length);
    }
  };

  const bootFrom = recorder.trace.length;
  try {
    const session = await call('POST', '/session', SESSION_PAYLOAD);
    sessionId = session && typeof session.sessionId === 'string' ? session.sessionId : null;
    if (sessionId === null) {
      throw new Error(`unexpected session payload: ${previewOf(session)}`);
    }
    await call('POST', `/session/${sessionId}/timeouts`, TIMEOUTS_PAYLOAD);
    recorder.record('session+timeouts', VERDICT.PASS, `session ${sessionId}`, bootFrom);

    const bootFromNav = recorder.trace.length;
    await call('POST', `/session/${sessionId}/url`, { url: appUrl });
    const ready = await execute(call, sessionId, WAIT_APP_READY_SCRIPT);
    await executeSync(call, sessionId, INSTALL_HOOKS_SCRIPT);
    const screenshot = await call('GET', `/session/${sessionId}/screenshot`);
    const png = Buffer.from(String(screenshot), 'base64');
    const isPng = png.length >= 8 && png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(SCREENSHOT_FILE, png);
    if (ready !== true) {
      recorder.record('boot+navigate+screenshot', (ready && ready.verdict) || VERDICT.APP_DEFECT, (ready && ready.reason) || 'app never became ready', bootFromNav);
      recordAllSkipped('app boot failed');
    } else if (!isPng || png.length < SCREENSHOT_MIN_BYTES) {
      recorder.record('boot+navigate+screenshot', VERDICT.ENGINE_DEFECT, `screenshot unusable: ${png.length} bytes, PNG magic ${isPng ? 'ok' : 'missing'}`, bootFromNav);
    } else {
      recorder.record('boot+navigate+screenshot', VERDICT.PASS, `app ready at ${appUrl}; screenshot ${png.length} bytes -> ${SCREENSHOT_FILE}`, bootFromNav);
    }
    // The remaining checks are independent of the screenshot: they run
    // whenever the app itself became ready, so one engine defect does not
    // forfeit the rest of the assessment.
    appReady = ready === true;
  } catch (error) {
    const classification = classifyDriverError(error);
    recorder.record('session', classification, String(error && error.message ? error.message : error), bootFrom);
    recordAllSkipped(classification === VERDICT.UNSUPPORTED_API ? 'session could not be created' : 'driver or session unavailable');
  }

  if (appReady) {
    await runCheck(call, recorder, 'storage-apis', VERDICT.UNSUPPORTED_API, sessionId, async (client, id) => {
      const report = await execute(client, id, STORAGE_APIS_SCRIPT);
      // Same injection-rule reason as the env settings: probe through a Map.
      const probes = new Map(Object.entries(report ?? {}));
      const missing = ['localStorageApi', 'indexedDbApi', 'workerApi'].filter((key) => !probes.get(key));
      if (missing.length > 0) {
        return { ok: false, verdict: VERDICT.UNSUPPORTED_API, reason: `missing APIs: ${missing.join(', ')}`, report };
      }
      if (report.localStorageRoundTrip !== true) {
        return { ok: false, verdict: VERDICT.UNSUPPORTED_API, reason: `localStorage round-trip failed: ${report.localStorageRoundTrip}`, report };
      }
      return { ok: true, reason: 'localStorage + indexedDB + Worker present', report };
    });

    await runCheck(call, recorder, 'entity-persistence', VERDICT.APP_DEFECT, sessionId, async (client, id) => {
      await execute(client, id, DISMISS_ONBOARDING_SCRIPT);
      const nav = await executeSync(client, id, CLICK_NAV_SCRIPT, ['editor']);
      if (nav && nav.ok === false) return nav;
      const name = `${ENTITY_NAME_PREFIX}${Date.now()}`;
      const created = await execute(client, id, CREATE_ENTITY_SCRIPT, [name]);
      if (created && created.ok === false) return created;
      const canonical = await execute(client, id, WAIT_CANONICAL_SCRIPT, [name]);
      if (canonical && canonical.ok === false) return canonical;
      // Force a reload via a distinct URL: same-URL navigate may no-op.
      await client('POST', `/session/${id}/url`, { url: `${appUrl}?ladybird-smoke=${Date.now()}` });
      const ready = await execute(client, id, WAIT_APP_READY_SCRIPT);
      if (ready !== true) return { ok: false, verdict: VERDICT.ALPHA_UNSTABLE, reason: 'app never re-ready after reload' };
      await executeSync(client, id, INSTALL_HOOKS_SCRIPT);
      await execute(client, id, DISMISS_ONBOARDING_SCRIPT);
      await executeSync(client, id, CLICK_NAV_SCRIPT, ['library']);
      const found = await execute(client, id, FIND_ENTITY_SCRIPT, [name]);
      if (found && found.ok === false) return found;
      return { ok: true, reason: `created ${name}, canonical write confirmed, present after reload`, created: name, canonical: previewOf(canonical), reload: previewOf(found) };
    });

    await runCheck(call, recorder, 'library-search', VERDICT.APP_DEFECT, sessionId, async (client, id) => {
      await executeSync(client, id, CLICK_NAV_SCRIPT, ['library']);
      const rows = await executeSync(client, id, ROW_COUNT_SCRIPT);
      if (rows && rows.ok === false) return rows;
      return execute(client, id, LIBRARY_SEARCH_SCRIPT, [rows.firstName]);
    });

    await runCheck(call, recorder, 'graph-svg', VERDICT.APP_DEFECT, sessionId, async (client, id) => {
      const nav = await executeSync(client, id, CLICK_NAV_SCRIPT, ['graph']);
      if (nav && nav.ok === false) return nav;
      return execute(client, id, GRAPH_SVG_SCRIPT);
    });

    await runCheck(call, recorder, 'export-json', VERDICT.APP_DEFECT, sessionId, async (client, id) => {
      const nav = await executeSync(client, id, CLICK_NAV_SCRIPT, ['export']);
      if (nav && nav.ok === false) return nav;
      const clicked = await execute(client, id, EXPORT_JSON_SCRIPT);
      if (clicked && clicked.ok === false) return clicked;
      return {
        ok: true,
        partial: true,
        reason: 'JSON export button clicked with no console/runtime errors; partial because WebDriver cannot intercept the download payload',
        label: clicked && clicked.label,
      };
    });
  }

  if (sessionId !== null) {
    try {
      await call('DELETE', `/session/${sessionId}`);
    } catch {
      // Session teardown is best-effort on an alpha.
    }
  }

  try {
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(RESULTS_JSON, JSON.stringify({ status: 'done', appUrl, checks: recorder.results, trace: recorder.trace }, null, 2));
  } catch (error) {
    console.error(`ladybird-smoke: could not write results: ${error.message}`);
  }

  const counts = {};
  for (const result of recorder.results) {
    counts[result.classification] = (counts[result.classification] || 0) + 1;
  }
  console.log(JSON.stringify({ status: 'done', appUrl, checks: recorder.results, counts }, null, 2));
  const failed = recorder.results.some((result) => FAILURE_VERDICTS.includes(result.classification));
  return failed ? 1 : 0;
};

if (process.argv.includes('--help')) {
  console.log(USAGE);
  process.exitCode = 0;
} else {
  process.exitCode = await main(process.env);
}
