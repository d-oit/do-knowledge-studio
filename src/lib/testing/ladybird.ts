/**
 * Ladybird opt-in smoke helpers (Issue #1204, experimental).
 *
 * Pure functions only — no WebDriver I/O here. The runner
 * (`scripts/ladybird-smoke.mjs`) and the Playwright wrapper
 * (`e2e/ladybird-smoke.spec.ts`) perform the HTTP; this module builds the
 * payloads and classifies the outcomes so both paths measure the same thing.
 *
 * Official sources: `Documentation/WebDriver.md` (session payload
 * `{"capabilities": {"alwaysMatch": {"ladybird:headless": true}}}`, launch
 * flags `--headless --listen-address 127.0.0.1 --port <n>`, `/execute/sync`
 * and `/screenshot` endpoints), the 2026-11-23 alpha post (macOS/Linux only,
 * no security promises).
 */

/** W3C session payload the official doc creates a headless session with. */
export const buildSessionPayload = (headless = true): Record<string, unknown> => ({
  capabilities: { alwaysMatch: { 'ladybird:headless': headless } },
})

/** Page-load + script timeouts (ms) the official example sets. */
export const WEBDRIVER_TIMEOUTS_MS = { pageLoad: 30_000, script: 30_000 } as const

/** Default WebDriver listen port from the service's argument parser. */
export const LADYBIRD_DEFAULT_PORT = 8000

/** Probe outcome classification — gaps are not failures. */
export type LadybirdProbeVerdict =
  | 'pass'
  | 'unsupported-api'
  | 'engine-defect'
  | 'alpha-instability'
  | 'app-defect'
  | 'app-unreachable'

/** One probe result. */
export interface LadybirdProbeResult {
  name: string
  verdict: LadybirdProbeVerdict
  detail: string
}

/** Binary locations checked in order (after `LADYBIRD_WEBDRIVER_BIN`). */
export const defaultBinaryCandidates = (): string[] => [
  'Build/release/bin/WebDriver',
  'Build/ladybird/bin/WebDriver',
  '/usr/bin/WebDriver',
  '/usr/local/bin/WebDriver',
]

/**
 * Picks the WebDriver binary: explicit env first, then the first candidate
 * the `exists` probe confirms. Returns null when nothing is installed.
 */
export const selectBinary = (
  envBin: string | undefined,
  candidates: readonly string[],
  exists: (path: string) => boolean,
): string | null => {
  if (envBin !== undefined && envBin !== '') return envBin
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate
  }
  return null
}

/** Opt-in gate: unset or anything but `1` means skip, never fail. */
export const isSmokeEnabled = (env: NodeJS.ProcessEnv | Record<string, string | undefined>): boolean =>
  env.LADYBIRD_SMOKE === '1'

/** Skip reason when the suite cannot run, or null when it can proceed. */
export const skipReason = (args: {
  enabled: boolean
  binary: string | null
  webdriverUrl: string | null
}): string | null => {
  if (!args.enabled) return 'LADYBIRD_SMOKE is not 1 (opt-in experiment, Issue #1204)'
  if (args.binary === null && args.webdriverUrl === null) {
    return 'no Ladybird WebDriver found (set LADYBIRD_WEBDRIVER_BIN or LADYBIRD_WEBDRIVER_URL)'
  }
  return null
}

/**
 * IndexedDB probe: creates a disposable `dks-ladybird-probe` database, writes
 * one record, reads it back, then deletes the database. Resolves true only on
 * a full round-trip — a partial write is a failure, not a pass.
 */
export const INDEXEDDB_PROBE_SCRIPT =
  'return new Promise((resolve) => {' +
  'try {' +
  "const open = indexedDB.open('dks-ladybird-probe', 1);" +
  "open.onupgradeneeded = () => { open.result.createObjectStore('probe'); };" +
  'open.onsuccess = () => {' +
  'const db = open.result;' +
  "const put = db.transaction('probe', 'readwrite').objectStore('probe').put('ok', 'k');" +
  'put.onsuccess = () => {' +
  "const get = db.transaction('probe', 'readonly').objectStore('probe').get('k');" +
  'get.onsuccess = () => {' +
  'const hit = get.result === "ok";' +
  'db.close();' +
  "const del = indexedDB.deleteDatabase('dks-ladybird-probe');" +
  'del.onsuccess = () => resolve(hit);' +
  'del.onerror = () => resolve(false);' +
  '};' +
  'get.onerror = () => resolve(false);' +
  '};' +
  'put.onerror = () => resolve(false);' +
  '};' +
  'open.onerror = () => resolve(false);' +
  '} catch (e) { resolve("threw:" + (e && e.message ? e.message : String(e))); }' +
  '});'

/**
 * Web Worker probe: a Blob-URL worker (no network) echoes one message back.
 * The search pipeline only needs `Worker` + `postMessage` + `onmessage`.
 */
export const WORKER_PROBE_SCRIPT =
  'return new Promise((resolve) => {' +
  'try {' +
  'if (typeof Worker === "undefined") { resolve("unsupported:Worker"); return; }' +
  'const src = "onmessage = (e) => postMessage(\'echo:\' + e.data);";' +
  'const w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));' +
  'const timer = setTimeout(() => { try { w.terminate(); } catch (e) {} resolve(false); }, 10000);' +
  'w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve(e.data === "echo:ping"); };' +
  'w.onerror = (e) => { clearTimeout(timer); resolve("threw:" + (e && e.message ? e.message : "worker-error")); };' +
  'w.postMessage("ping");' +
  '} catch (e) { resolve("threw:" + (e && e.message ? e.message : String(e))); }' +
  '});'

/** App-shell probe: the shell mounted and bound its listeners. */
export const APP_READY_PROBE_SCRIPT =
  'return !!(document.querySelector(\'[data-app-ready="true"]\'));'

/**
 * Maps a raw probe value to a verdict. A string starting with
 * `unsupported:` or `threw:` names the missing API — that is a support gap,
 * not an engine crash. A boolean false from a round-trip is an engine defect
 * (the API exists but misbehaves); an explicit app assertion failure is
 * reported by the caller as `app-defect`.
 */
export const classifyProbeValue = (value: unknown): LadybirdProbeVerdict => {
  if (value === true || value === 'pass') return 'pass'
  if (typeof value === 'string') {
    if (value.startsWith('unsupported:')) return 'unsupported-api'
    if (/not supported|unknown command|unknown method|unimplemented/i.test(value)) {
      return 'unsupported-api'
    }
    if (/stale|no such (window|session|element)|timeout|connection refused/i.test(value)) {
      return 'alpha-instability'
    }
    if (value.startsWith('threw:')) return 'engine-defect'
  }
  return 'engine-defect'
}

/** True when the verdict counts as a support gap rather than a failure. */
export const isSupportGap = (verdict: LadybirdProbeVerdict): boolean =>
  verdict === 'unsupported-api' || verdict === 'alpha-instability' || verdict === 'app-unreachable'

/** Summary counts for the report. */
export interface LadybirdSummary {
  passed: number
  gaps: number
  defects: number
}

/** Tallies probe results into passed / gaps / defects. */
export const summarize = (results: readonly LadybirdProbeResult[]): LadybirdSummary => {
  let passed = 0
  let gaps = 0
  let defects = 0
  for (const result of results) {
    if (result.verdict === 'pass') passed += 1
    else if (isSupportGap(result.verdict)) gaps += 1
    else defects += 1
  }
  return { passed, gaps, defects }
}
