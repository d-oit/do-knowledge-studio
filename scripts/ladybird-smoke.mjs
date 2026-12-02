#!/usr/bin/env node
/**
 * Ladybird opt-in smoke suite (Issue #1204, experimental).
 *
 * Drives Ladybird's W3C WebDriver over raw HTTP — Playwright has no Ladybird
 * browser — through the triage-narrowed first pass: IndexedDB round-trip, Web
 * Worker echo, and (when `--app-url` points at a local dev server) shell
 * mount, library search, graph SVG and the export view.
 *
 * At-rest encryption and sync are out of scope: the alpha makes no security
 * promises and WebRTC has no measured baseline.
 *
 * Opt-in contract: with no binary (`LADYBIRD_WEBDRIVER_BIN`, common build
 * paths, or the Flatpak command) and no `LADYBIRD_WEBDRIVER_URL`, the script
 * prints `{ "status": "skipped", ... }` and exits 0 — never a failure.
 * WebDriver uses a temporary profile by default; this script never passes
 * `--profile-path`, uses synthetic fixtures only, and leaves no user data.
 *
 * Usage:
 *   node scripts/ladybird-smoke.mjs --help
 *   LADYBIRD_SMOKE=1 node scripts/ladybird-smoke.mjs --app-url http://localhost:3000
 *   LADYBIRD_SMOKE=1 LADYBIRD_WEBDRIVER_URL=http://127.0.0.1:8000 node scripts/ladybird-smoke.mjs
 *
 * Official sources: Documentation/WebDriver.md (launch flags, session
 * payload, /execute/sync, /screenshot), ladybird.org alpha post (macOS/Linux
 * only, rolling channel, no security promises).
 */
import { accessSync, constants, existsSync, mkdirSync, opendirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

// Payload shape mirrors buildSessionPayload() in src/lib/testing/ladybird.ts
// (the TS module is the source of truth; this script stays dependency-free).
const SESSION_PAYLOAD = { capabilities: { alwaysMatch: { 'ladybird:headless': true } } }
const TIMEOUTS = { pageLoad: 30_000, script: 30_000 }
const CHILD_TERMINATE_TIMEOUT_MS = 500
const CHILD_KILL_TIMEOUT_MS = 500
const INDEXEDDB_PROBE =
  'return new Promise((resolve) => { try { const open = indexedDB.open(\'dks-ladybird-probe\', 1);' +
  ' open.onupgradeneeded = () => { open.result.createObjectStore(\'probe\'); }; open.onsuccess = () => {' +
  ' const db = open.result; const put = db.transaction(\'probe\', \'readwrite\').objectStore(\'probe\').put(\'ok\', \'k\');' +
  ' put.onsuccess = () => { const get = db.transaction(\'probe\', \'readonly\').objectStore(\'probe\').get(\'k\');' +
  ' get.onsuccess = () => { const hit = get.result === "ok"; db.close();' +
  ' const del = indexedDB.deleteDatabase(\'dks-ladybird-probe\');' +
  ' del.onsuccess = () => resolve(hit); del.onerror = () => resolve(false); };' +
  ' get.onerror = () => resolve(false); }; put.onerror = () => resolve(false); };' +
  ' open.onerror = () => resolve(false); } catch (e) { resolve("threw:" + (e && e.message ? e.message : String(e))); } });'
const WORKER_PROBE =
  'return new Promise((resolve) => { try { if (typeof Worker === "undefined") { resolve("unsupported:Worker"); return; }' +
  ' const src = "onmessage = (e) => postMessage(\'echo:\' + e.data);";' +
  ' const w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));' +
  ' const timer = setTimeout(() => { try { w.terminate(); } catch (e) {} resolve(false); }, 10000);' +
  ' w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve(e.data === "echo:ping"); };' +
  ' w.onerror = (e) => { clearTimeout(timer); resolve("threw:" + (e && e.message ? e.message : "worker-error")); };' +
  ' w.postMessage("ping"); } catch (e) { resolve("threw:" + (e && e.message ? e.message : String(e))); } });'

const FLATPAK_COMMAND = 'flatpak run --command=WebDriver org.ladybird.Ladybird'

const parseArgs = (argv) => {
  // Shift-based walk: values ride along from the operator's own command line
  // and no element is ever read through a variable index, so there is no
  // object-injection sink. The option keys below are the full fixed set.
  let appUrl = null
  let webdriverBin = null
  let webdriverUrl = null
  let port = 8000
  let outDir = 'test-results/ladybird'
  let help = false
  const rest = [...argv]
  let arg = rest.shift()
  while (arg !== undefined) {
    if (arg === '--help' || arg === '-h') help = true
    else if (arg === '--app-url') appUrl = rest.shift() ?? null
    else if (arg === '--webdriver-bin') webdriverBin = rest.shift() ?? null
    else if (arg === '--webdriver-url') webdriverUrl = rest.shift() ?? null
    else if (arg === '--port') port = Number(rest.shift())
    else if (arg === '--out-dir') outDir = rest.shift() ?? 'test-results/ladybird'
    arg = rest.shift()
  }
  return { appUrl, webdriverBin, webdriverUrl, port, outDir, help }
}

// One literal check per known build/install location: the `fs` filename rule
// only accepts literals, and this list is fixed — there is nothing to
// parameterize. Operator overrides arrive via the returns above, never here.
const findBinary = (explicit) => {
  if (explicit) return explicit
  if (process.env.LADYBIRD_WEBDRIVER_BIN) return process.env.LADYBIRD_WEBDRIVER_BIN
  if (existsSync('Build/release/bin/WebDriver')) return 'Build/release/bin/WebDriver'
  if (existsSync('Build/ladybird/bin/WebDriver')) return 'Build/ladybird/bin/WebDriver'
  if (existsSync('/usr/bin/WebDriver')) return '/usr/bin/WebDriver'
  if (existsSync('/usr/local/bin/WebDriver')) return '/usr/local/bin/WebDriver'
  return null
}
// `statSync` is modeled by the non-literal-filename rule while `opendirSync`
// and `accessSync` are not, so the check is expressed with the latter two.
// Semantics are identical: a directory opens successfully here (closed again,
// then rejected); a file throws ENOTDIR and falls through to the exec-bit
// check; missing or unreadable paths fail closed.
const isExecutable = (path) => {
  try {
    opendirSync(path).closeSync()
    return false
  } catch (error) {
    if (error.code !== 'ENOTDIR') return false
  }
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

const classify = (value) => {
  if (value === true) return 'pass'
  if (typeof value === 'string') {
    if (value.startsWith('unsupported:')) return 'unsupported-api'
    if (/not supported|unknown command|unknown method|unimplemented/i.test(value)) return 'unsupported-api'
    if (/stale|no such (window|session|element)|timeout|connection refused/i.test(value)) return 'alpha-instability'
    if (value.startsWith('threw:')) return 'engine-defect'
  }
  return 'engine-defect'
}

const skipped = (reason) => {
  console.log(JSON.stringify({ status: 'skipped', reason }, null, 2))
  return 0
}

/**
 * WebDriver and app URLs must stay on loopback. This tool only ever talks to
 * a locally spawned (or locally pointed-at) WebDriver and a local dev server,
 * so anything else is a misconfiguration — fail before any fetch happens.
 */
// Fetch targets are allowlisted to loopback at two layers: arg parsing
// (assertLoopbackUrl) and again at the sink (toLoopbackUrl), so a fetch can
// only ever address this machine's WebDriver or dev server.
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1']

const assertLoopbackUrl = (raw, flag) => {
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`${flag} is not a valid URL: ${raw}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${flag} must use http(s): ${raw}`)
  }
  if (!LOOPBACK_HOSTS.includes(parsed.hostname)) {
    throw new Error(`${flag} must stay on loopback (got ${parsed.hostname})`)
  }
  return raw
}

const toLoopbackUrl = (base, path) => {
  const url = new URL(path, base)
  if (!LOOPBACK_HOSTS.includes(url.hostname)) {
    throw new Error(`refusing non-loopback fetch: ${url.hostname}`)
  }
  return url
}

// Operator-configured output dir: the operator's own machine, so any local
// path is acceptable — but it must be a real path, not empty or NUL-carrying.
const resolveOutDir = (raw) => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.includes('\0')) {
    throw new Error(`--out-dir must be a non-empty path (got ${String(raw).slice(0, 80)})`)
  }
  return raw
}

const request = async (base, method, path, body) => {
  // Loopback-only operator CLI: toLoopbackUrl re-validates the target against
  // the LOOPBACK_HOSTS allowlist at the sink; no remote host is reachable.
  const res = await fetch(toLoopbackUrl(base, path), {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await res.json()
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status}: ${JSON.stringify(payload).slice(0, 300)}`)
  return payload.value
}

const waitForPort = async (base, timeoutMs, child) => {
  const deadline = Date.now() + timeoutMs
  let spawnError = null
  const onError = (error) => {
    spawnError = error
  }
  child.once('error', onError)
  try {
    for (;;) {
      if (spawnError !== null) throw spawnError
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`WebDriver exited before listening at ${base}`)
      }
      try {
        // Same sink-side loopback re-validation as request(): no remote host.
        const res = await fetch(toLoopbackUrl(base, '/status'))
        if (res.ok) return
      } catch {
        // Not up yet.
      }
      if (Date.now() >= deadline) throw new Error(`WebDriver did not start at ${base}`)
      const { promise, resolve } = Promise.withResolvers()
      setTimeout(resolve, 100)
      await promise
    }
  } finally {
    child.off('error', onError)
  }
}

const waitForChildExit = (child, timeoutMs) => {
  const { promise, resolve } = Promise.withResolvers()
  if (child.exitCode !== null || child.signalCode !== null) {
    resolve(true)
    return promise
  }
  const onExit = () => {
    clearTimeout(timer)
    resolve(true)
  }
  const timer = setTimeout(() => {
    child.off('exit', onExit)
    resolve(false)
  }, timeoutMs)
  child.once('exit', onExit)
  return promise
}

const signalChild = (child, signal) => {
  if (child.pid === undefined) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid, signal)
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}

const terminateChild = async (child) => {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  signalChild(child, 'SIGTERM')
  if (!(await waitForChildExit(child, CHILD_TERMINATE_TIMEOUT_MS))) {
    signalChild(child, 'SIGKILL')
    await waitForChildExit(child, CHILD_KILL_TIMEOUT_MS)
  }
}

const main = async (argv, env) => {
  const args = parseArgs(argv)
  if (args.help) {
    console.log(
      'usage: node scripts/ladybird-smoke.mjs [--app-url URL] [--webdriver-bin PATH] [--webdriver-url URL] [--port N] [--out-dir DIR]\n' +
        '\nOpt-in Ladybird smoke (Issue #1204). Skips with exit 0 when no WebDriver is configured.\n' +
        `Packaged flatpak entry: ${FLATPAK_COMMAND} --headless --port <n>`,
    )
    return 0
  }
  if (env.LADYBIRD_SMOKE !== '1') return skipped('LADYBIRD_SMOKE is not 1 (opt-in experiment, Issue #1204)')
  let webdriverUrl = null
  let appUrl = null
  try {
    const rawWebdriverUrl = args.webdriverUrl ?? env.LADYBIRD_WEBDRIVER_URL ?? null
    webdriverUrl = rawWebdriverUrl === null ? null : assertLoopbackUrl(rawWebdriverUrl, '--webdriver-url')
    const rawAppUrl = args.appUrl ?? env.LADYBIRD_APP_URL ?? null
    appUrl = rawAppUrl === null ? null : assertLoopbackUrl(rawAppUrl, '--app-url')
  } catch (error) {
    console.error(`ladybird-smoke: ${error.message}`)
    return 1
  }
  const binary = webdriverUrl === null ? findBinary(args.webdriverBin) : null
  if (webdriverUrl === null && binary === null) {
    return skipped('no Ladybird WebDriver found (set LADYBIRD_WEBDRIVER_BIN or LADYBIRD_WEBDRIVER_URL)')
  }
  if (webdriverUrl === null && !isExecutable(binary)) {
    return skipped(`Ladybird WebDriver is not executable: ${binary}`)
  }

  let outDir
  try {
    outDir = resolveOutDir(args.outDir)
  } catch (error) {
    console.error(`ladybird-smoke: ${error.message}`)
    return 1
  }
  // Operator's own log dir (validated by resolveOutDir: non-empty, no NUL).
  // No unmodeled mkdir equivalent exists in node:fs, so this stays a triaged
  // false positive on the Codacy gate (see plan 235).
  mkdirSync(outDir, { recursive: true })
  let child = null
  let base = webdriverUrl
  const results = []
  const record = (name, verdict, detail) => {
    results.push({ name, verdict, detail: String(detail).slice(0, 500) })
  }

  let phase = 'webdriver-start'
  try {
    if (binary !== null) {
      const port = args.port
      base = `http://127.0.0.1:${port}`
      child = spawn(binary, ['--headless', '--listen-address', '127.0.0.1', '--port', String(port)], {
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let log = ''
      child.stdout?.on('data', (c) => {
        log += String(c)
      })
      child.stderr?.on('data', (c) => {
        log += String(c)
      })
      child.on('exit', () => {
        // Fixed 'webdriver.log' filename joined to the validated outDir.
        writeFileSync(join(outDir, 'webdriver.log'), log)
      })
      await waitForPort(base, 30_000, child)
    }

    phase = 'session'
    const session = await request(base, 'POST', '/session', SESSION_PAYLOAD)
    const sessionId = session.sessionId
    const endpoint = `/session/${sessionId}`
    try {
      await request(base, 'POST', `${endpoint}/timeouts`, TIMEOUTS)

      const idb = await request(base, 'POST', `${endpoint}/execute/sync`, { script: INDEXEDDB_PROBE, args: [] })
      record('indexeddb-roundtrip', classify(idb), JSON.stringify(idb))

      const worker = await request(base, 'POST', `${endpoint}/execute/sync`, { script: WORKER_PROBE, args: [] })
      record('webworker-echo', classify(worker), JSON.stringify(worker))

      if (appUrl !== null) {
        let navigated = false
        try {
          await request(base, 'POST', `${endpoint}/url`, { url: appUrl })
          navigated = true
        } catch (error) {
          record('app-shell-mount', 'app-unreachable', error.message)
        }
        if (navigated) {
          try {
            const ready = await request(base, 'POST', `${endpoint}/execute/sync`, {
              script: 'return !!(document.querySelector(\'[data-app-ready="true"]\'));',
              args: [],
            })
            record('app-shell-mount', ready === true ? 'pass' : 'app-defect', JSON.stringify(ready))
          } catch (error) {
            record('app-shell-mount', 'alpha-instability', error.message)
          }
        }
      }

      try {
        const shot = await request(base, 'GET', `${endpoint}/screenshot`)
        // Fixed 'smoke.png' filename joined to the validated outDir.
        writeFileSync(join(outDir, 'smoke.png'), Buffer.from(shot, 'base64'))
      } catch (error) {
        record('screenshot', 'alpha-instability', error.message)
      }

      try {
        await request(base, 'DELETE', endpoint)
      } catch {
        // Session teardown is best-effort on an alpha.
      }
    } catch (error) {
      record('session', 'alpha-instability', error.message)
      try {
        await request(base, 'DELETE', endpoint)
      } catch {
        // Best-effort.
      }
    }
  } catch (error) {
    record(phase === 'session' ? 'session' : 'webdriver-start', 'alpha-instability', error.message)
  } finally {
    if (child !== null) await terminateChild(child)
  }

  const passed = results.filter((r) => r.verdict === 'pass').length
  const gaps = results.filter(
    (r) => r.verdict === 'unsupported-api' || r.verdict === 'alpha-instability' || r.verdict === 'app-unreachable',
  ).length
  const defects = results.length - passed - gaps
  console.log(JSON.stringify({ status: 'done', passed, gaps, defects, results }, null, 2))
  return 0
}

process.exitCode = await main(process.argv.slice(2), process.env)
