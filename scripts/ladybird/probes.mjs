/**
 * In-page WebDriver probe scripts for the Ladybird smoke (Issue #1204).
 *
 * Each constant is a W3C WebDriver function body: sync scripts `return` a
 * value, async scripts poll and call `done(value)`. Protocol: `{ ok: true,
 * ... }` passes; `{ ok: false, verdict?, reason? }` fails with the check's own
 * classification when it knows better than the caller's default.
 *
 * The scripts encode this app's real surfaces: `[data-app-ready="true"]` (the
 * shell mount marker), `nav[aria-label="Main navigation"]`, the editor's
 * `#entity-name` input and save button, the `dks-canonical` IndexedDB record
 * (`state` / `studio-corpus`), library rows whose accessible name is
 * "Open <entity>", the "Search library" input, and JSON export in the export
 * view. App-side constants are mirrored here on purpose: the smoke must not
 * import application code.
 */

const APP_READY_WAIT_MS = 20_000;
const UI_WAIT_MS = 10_000;
const EXPORT_SETTLE_MS = 1_500;
const ONBOARDING_WAIT_MS = 5_000;
const POLL_INTERVAL_MS = 150;

/** In-page marker key for the localStorage round-trip probe; removed after use. */
const STORAGE_PROBE_KEY = '__ladybird_probe';
/** Completion flag of the first-run onboarding gate (#1064), from src/lib/onboarding/tour. */
const ONBOARDING_COMPLETED_KEY = 'dks-onboarding-completed-v1';

/** Polls a selector into `resolve(true)` or a classified failure. */
const waitScript = (selector, timeoutMs, failureReason) => `return new Promise((resolve) => {
  const deadline = Date.now() + ${timeoutMs};
  const poll = () => {
    if (document.querySelector(${selector})) { resolve(true); return; }
    if (Date.now() >= deadline) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: ${failureReason} }); return; }
    setTimeout(poll, ${POLL_INTERVAL_MS});
  };
  poll();
})`;

/** Installs console + runtime error capture. Runs after navigation, so very
 * early load errors are out of reach — a documented limit of WebDriver-only
 * hooking (no CDP). */
export const INSTALL_HOOKS_SCRIPT = `return (function () {
  if (window.__ladybirdSmoke === undefined) {
    const state = { errors: [], consoleErrors: [], consumedErrors: 0, consumedConsole: 0 };
    window.__ladybirdSmoke = state;
    window.addEventListener('error', (event) => {
      state.errors.push('error: ' + (event.message || 'unknown'));
    });
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      state.errors.push('unhandledrejection: ' + (reason && reason.message ? reason.message : String(reason)));
    });
    const originalError = console.error.bind(console);
    console.error = (...parts) => {
      state.consoleErrors.push(parts.map((part) => String(part)).join(' '));
      originalError(...parts);
    };
  }
  return true;
}())`;

/** Returns and consumes the errors captured since the previous read. */
export const READ_ERRORS_SCRIPT = `return (function () {
  const state = window.__ladybirdSmoke;
  if (!state) return { errors: [], consoleErrors: [] };
  const errors = state.errors.slice(state.consumedErrors);
  const consoleErrors = state.consoleErrors.slice(state.consumedConsole);
  state.consumedErrors = state.errors.length;
  state.consumedConsole = state.consoleErrors.length;
  return { errors, consoleErrors };
}())`;

export const WAIT_APP_READY_SCRIPT = waitScript(
  "'[data-app-ready=\"true\"]'",
  APP_READY_WAIT_MS,
  `'app shell never signalled readiness ([data-app-ready=true]) within ${APP_READY_WAIT_MS}ms'`,
);

/** Mirrors e2e/helpers/navigation.ts: the gate is decided by the completion
 * flag, so the flag is read first instead of sampling the DOM once. */
export const DISMISS_ONBOARDING_SCRIPT = `return new Promise((resolve) => {
  const dialog = () => document.querySelector('[role="dialog"]');
  try {
    if (localStorage.getItem('${ONBOARDING_COMPLETED_KEY}') !== null) { resolve(true); return; }
  } catch (error) { resolve({ ok: false, verdict: 'ENGINE-DEFECT', reason: 'threw: ' + String(error && error.message) }); return; }
  const startedAt = Date.now();
  const pollGate = () => {
    if (dialog()) { dismiss(); return; }
    if (Date.now() - startedAt >= ${ONBOARDING_WAIT_MS}) { resolve(true); return; }
    setTimeout(pollGate, ${POLL_INTERVAL_MS});
  };
  const dismiss = () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const deadline = Date.now() + ${ONBOARDING_WAIT_MS};
    const pollClosed = () => {
      if (!dialog()) { resolve(true); return; }
      if (Date.now() >= deadline) {
        const skip = Array.from(document.querySelectorAll('button')).find((b) => /skip tour/i.test(b.textContent || ''));
        if (skip) { skip.click(); resolve('dismissed-via-skip-button'); return; }
        resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'onboarding dialog did not close on Escape' });
        return;
      }
      setTimeout(pollClosed, ${POLL_INTERVAL_MS});
    };
    pollClosed();
  };
  pollGate();
})`;

export const CLICK_NAV_SCRIPT = `return (function (pattern) {
  const nav = document.querySelector('nav[aria-label="Main navigation"]');
  if (!nav) return { ok: false, verdict: 'APP-DEFECT', reason: 'main navigation not found' };
  const buttons = Array.from(nav.querySelectorAll('button'));
  const label = (b) => ((b.getAttribute('aria-label') || b.textContent || '')).trim();
  const target = buttons.find((b) => new RegExp(pattern, 'i').test(label(b)));
  if (!target) {
    return { ok: false, verdict: 'APP-DEFECT', reason: 'no nav button matching /' + pattern + '/i (have: ' + buttons.map(label).join(', ') + ')' };
  }
  target.click();
  return { ok: true, label: label(target) };
}(arguments[0]))`;

/** Creates one entity through the editor UI: new → fill #entity-name (native
 * setter so React sees the change) → save. */
export const CREATE_ENTITY_SCRIPT = `return new Promise((resolve) => {
  const name = arguments[0];
  const labelOf = (b) => ((b.getAttribute('aria-label') || b.textContent || '')).trim();
  try {
    const nav = document.querySelector('nav[aria-label="Main navigation"]');
    const button = Array.from(document.querySelectorAll('button')).find(
      (b) => /new|create|add/i.test(labelOf(b)) && !(nav && nav.contains(b)),
    );
    if (!button) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'no new-entity button in the editor view' }); return; }
    button.click();
    const deadline = Date.now() + ${UI_WAIT_MS};
    const pollInput = () => {
      const nameInput = document.querySelector('#entity-name');
      if (!nameInput) {
        if (Date.now() >= deadline) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: '#entity-name never appeared after clicking new' }); return; }
        setTimeout(pollInput, ${POLL_INTERVAL_MS});
        return;
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(nameInput, name);
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      const save = Array.from(document.querySelectorAll('button')).find((b) => /save|commit/i.test(labelOf(b)));
      if (!save) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'no save button in the editor' }); return; }
      save.click();
      resolve({ ok: true, name });
    };
    pollInput();
  } catch (error) {
    resolve({ ok: false, verdict: 'ENGINE-DEFECT', reason: 'threw: ' + String(error && error.message) });
  }
})`;

/** Polls the canonical IndexedDB record until the new entity's name lands —
 * the write the reload check depends on (read-only; the record is never
 * modified). Opens without a version to attach to the app's current version. */
export const WAIT_CANONICAL_SCRIPT = `return new Promise((resolve) => {
  const name = arguments[0];
  const deadline = Date.now() + ${UI_WAIT_MS};
  const attempt = () => {
    const open = indexedDB.open('dks-canonical');
    open.onerror = () => resolve({ ok: false, verdict: 'ENGINE-DEFECT', reason: 'indexedDB.open(dks-canonical) failed: ' + String(open.error && open.error.message) });
    open.onsuccess = () => {
      const db = open.result;
      try {
        const read = db.transaction('state', 'readonly').objectStore('state').get('studio-corpus');
        read.onsuccess = () => {
          db.close();
          const bytes = read.result === undefined ? 0 : JSON.stringify(read.result).length;
          if (read.result !== undefined && JSON.stringify(read.result).indexOf(name) !== -1) { resolve({ ok: true, canonicalBytes: bytes }); return; }
          if (Date.now() >= deadline) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'canonical record never contained the new entity (bytes: ' + bytes + ')' }); return; }
          setTimeout(attempt, 250);
        };
        read.onerror = () => { db.close(); resolve({ ok: false, verdict: 'ENGINE-DEFECT', reason: 'canonical read failed: ' + String(read.error && read.error.message) }); };
      } catch (error) {
        db.close();
        resolve({ ok: false, verdict: 'ENGINE-DEFECT', reason: 'canonical transaction threw: ' + String(error && error.message) });
      }
    };
  };
  attempt();
})`;

/** Library rows are buttons whose accessible name is "Open <entity>". */
export const ROW_COUNT_SCRIPT = `return (function () {
  const rows = Array.from(document.querySelectorAll('button[aria-label]')).filter((b) => /^Open /.test((b.getAttribute('aria-label') || '').trim()));
  if (rows.length === 0) return { ok: false, verdict: 'APP-DEFECT', reason: 'library shows no entity rows (seed workspace missing?)' };
  const firstName = rows[0].getAttribute('aria-label').trim().replace(/^Open\\s+/, '');
  return { ok: true, count: rows.length, firstName };
}())`;

/** Persistence half of the entity check: the created name must show up as a
 * library row after the reload. */
export const FIND_ENTITY_SCRIPT = `return new Promise((resolve) => {
  const name = arguments[0];
  const matches = () => Array.from(document.querySelectorAll('button[aria-label]')).filter((b) => (b.getAttribute('aria-label') || '').indexOf(name) !== -1).length;
  const deadline = Date.now() + ${UI_WAIT_MS};
  const poll = () => {
    const rows = matches();
    if (rows > 0) { resolve({ ok: true, rows }); return; }
    if (Date.now() >= deadline) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'created entity ' + JSON.stringify(name) + ' not visible in the library after reload' }); return; }
    setTimeout(poll, ${POLL_INTERVAL_MS});
  };
  poll();
})`;

/** Types into the library search and requires the row set to shrink without
 * emptying — evidence that query results rendered. */
export const LIBRARY_SEARCH_SCRIPT = `return new Promise((resolve) => {
  const term = arguments[0];
  const rows = () => Array.from(document.querySelectorAll('button[aria-label]')).filter((b) => /^Open /.test((b.getAttribute('aria-label') || '').trim())).length;
  const input = document.querySelector('input[aria-label="Search library"]');
  if (!input) { resolve({ ok: false, verdict: 'UNSUPPORTED-API', reason: 'library search input (aria-label=Search library) not found' }); return; }
  const before = rows();
  if (before < 2) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'expected multiple seed entities to prove filtering, found ' + before }); return; }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, term);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const deadline = Date.now() + ${UI_WAIT_MS};
  const poll = () => {
    const after = rows();
    if (after > 0 && after < before) { resolve({ ok: true, before, after, term }); return; }
    if (Date.now() >= deadline) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'search for ' + JSON.stringify(term) + ' left ' + after + ' of ' + before + ' rows (no filtering observed)' }); return; }
    setTimeout(poll, ${POLL_INTERVAL_MS});
  };
  poll();
})`;

export const GRAPH_SVG_SCRIPT = `return new Promise((resolve) => {
  const deadline = Date.now() + ${UI_WAIT_MS};
  const poll = () => {
    const svgs = document.querySelectorAll('main svg, #main-content svg');
    if (svgs.length > 0) { resolve({ ok: true, svgCount: svgs.length }); return; }
    if (Date.now() >= deadline) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'graph view rendered no SVG element within ${UI_WAIT_MS}ms' }); return; }
    setTimeout(poll, 200);
  };
  poll();
})`;

/** Clicks the JSON export control and fails when the click produced console
 * or runtime errors. Partial by design: WebDriver cannot intercept the
 * download payload, so the bytes themselves are out of reach. */
export const EXPORT_JSON_SCRIPT = `return new Promise((resolve) => {
  const labelOf = (b) => ((b.getAttribute('aria-label') || b.textContent || '')).trim();
  const button = Array.from(document.querySelectorAll('button')).find((b) => /json/i.test(labelOf(b)));
  if (!button) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'no JSON export button in the export view' }); return; }
  const state = window.__ladybirdSmoke;
  const consumedErrors = state ? state.consumedErrors : 0;
  const consumedConsole = state ? state.consumedConsole : 0;
  button.click();
  setTimeout(() => {
    const problems = (state ? state.errors.slice(consumedErrors) : [])
      .concat(state ? state.consoleErrors.slice(consumedConsole) : [])
      .map((message) => String(message).slice(0, 200));
    if (problems.length > 0) { resolve({ ok: false, verdict: 'APP-DEFECT', reason: 'console/runtime errors after JSON export click: ' + problems.join(' | ') }); return; }
    if (state) { state.consumedErrors = state.errors.length; state.consumedConsole = state.consoleErrors.length; }
    resolve({ ok: true, label: labelOf(button) });
  }, ${EXPORT_SETTLE_MS});
})`;

/** Storage APIs + workspace presence: API surface, a localStorage round-trip
 * (dedicated key, removed after use), and the app's database list. */
export const STORAGE_APIS_SCRIPT = `return new Promise((resolve) => {
  const report = {
    localStorageApi: typeof localStorage !== 'undefined',
    indexedDbApi: typeof indexedDB !== 'undefined',
    workerApi: typeof Worker !== 'undefined',
    serviceWorkerApi: 'serviceWorker' in navigator,
    localStorageKeys: [],
    localStorageRoundTrip: null,
    databases: [],
    databasesApi: typeof (indexedDB && indexedDB.databases) === 'function',
  };
  try {
    if (report.localStorageApi) {
      report.localStorageKeys = Object.keys(localStorage);
      localStorage.setItem('${STORAGE_PROBE_KEY}', '1');
      const roundTrip = localStorage.getItem('${STORAGE_PROBE_KEY}');
      localStorage.removeItem('${STORAGE_PROBE_KEY}');
      report.localStorageRoundTrip = roundTrip === '1';
    }
  } catch (error) { report.localStorageRoundTrip = 'threw: ' + String(error && error.message); }
  const finish = () => resolve(report);
  if (report.indexedDbApi && report.databasesApi) {
    indexedDB.databases().then((names) => { report.databases = (names || []).map((d) => d.name); finish(); }, () => finish());
  } else { finish(); }
})`;
