#!/usr/bin/env node
/**
 * Local guard for the static-analysis hotspots this repository has actually paid
 * for (#1493, LESSON-071).
 *
 * Why this exists: Codacy's engines flag a handful of patterns that `pnpm lint`
 * does not carry, and they are only reported *after* a push. On PR #1516 a
 * 400-line Playwright fixture cost four full CI round trips — three Codacy
 * findings plus one CodeQL finding — each discovered a push late, each fix a
 * commit (with the pre-commit gate) plus a ten-to-fifteen minute wait. The
 * patterns were already written down in `agents-docs/GIT-WORKFLOW.md` as a
 * table of prose. Prose does not fail a build; this does.
 *
 * Scope is deliberately narrow. Each rule below matches the exact shape that
 * was flagged on a real PR, with a benign counterpart asserted in `--self-test`
 * so a detector that silently stops matching fails the gate instead of passing
 * everything (LESSON-046/047).
 *
 * Rules:
 *   1. `void-arrow-shorthand` — `(error) => (error ? reject(error) : resolve())`.
 *      Return a void expression from a braced body instead.
 *   2. `wire-derived-object-key` — a computed-key assignment whose key is an
 *      `Object.entries`/`Object.keys` loop variable. Build the bag with
 *      `Object.fromEntries` (or use `Headers.set`, or Node's flat name/value
 *      list) instead of `bag[name] = value`.
 *   3. `request-url-to-http-client` — an HTTP client call whose URL is a
 *      template literal interpolating request-derived data. Express the
 *      destination as constants plus a path (`{ hostname, port, path }`), which
 *      is the shape that states "the host cannot be influenced".
 *
 * Usage:
 *   node scripts/check-static-analysis-hotspots.mjs            # changed lines (gate)
 *   node scripts/check-static-analysis-hotspots.mjs --all      # whole tree (audit)
 *   node scripts/check-static-analysis-hotspots.mjs --self-test # detectors work
 */

import { execFile } from 'node:child_process'
import { opendirSync } from 'node:fs'
import { promisify } from 'node:util'
import { readTextFile } from './lib/read-text.mjs'
import { extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = join(fileURLToPath(import.meta.url), '..', '..')

/** Async exec used to read the changed-line map from git. */
const execFileAsync = promisify(execFile)

/** Ref the changed-line map is taken against (the PR base). */
const BASE_REF = process.env.HOTSPOT_BASE_REF ?? 'origin/main'

/** Files scanned. Tests and fixtures are excluded: they hold deliberate shapes. */
const SCAN_ROOTS = ['src', 'e2e', 'packages', 'scripts']

/** Extensions scanned. */
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'])

/** Directories never descended into. */
const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'coverage', '.next', 'build', '.turbo'])

/**
 * Path fragments excluded from scanning.
 *
 * Test suites legitimately contain the patterns as *inputs* to assertions, and
 * `scripts/` contains this file, whose own samples must not be reported.
 */
const SKIP_PATH_FRAGMENTS = ['.test.', '.spec.', '/src/test/', 'check-static-analysis-hotspots']

/** Identifiers that mark an interpolated value as request-derived (rule 3). */
const REQUEST_DERIVED = /(?:^|[^.\w])(request|req|params|query|searchParams|headers|url)\s*[.[]/u

/**
 * A call to an HTTP client whose first argument is a URL (rule 3): `fetch`,
 * `httpRequest`, `http.request`, `https.request`, `axios` or `got`.
 *
 * Written out rather than assembled from a client list: a pattern built by
 * interpolation is a non-literal `RegExp`, which is itself one of the findings
 * this script exists to prevent. The self-test's benign sample keeps the two in
 * step.
 */
const HTTP_CLIENT_CALL = /\b(?:fetch|httpRequest|http\.request|https\.request|axios|got)\s*\(/u

/** How many lines after an `Object.entries` loop header a keyed write may sit. */
const OBJECT_ENTRIES_WINDOW = 30

/** Loop-over-entries header, capturing the destructured key variable. */
const ENTRIES_LOOP = /for\s*\(\s*const\s*\[\s*([A-Za-z_$][\w$]*)\s*,/u

/**
 * Arrow function returning a parenthesised ternary that settles a promise.
 *
 * Narrowed deliberately. A value-returning arrow (`xs.map((x) => (x.ok ? a : b))`)
 * is idiomatic and correct; what the static analyses object to is a *void*
 * context, and the shape that was actually flagged is a Promise executor's
 * settle callback written as a shorthand. Matching only `reject(`/`resolve(`
 * keeps the rule honest rather than noisy.
 */
const VOID_ARROW = /=>\s*\([^;\n]*\?[^;\n]*:[^;\n]*\)/u
const SETTLE_CALL = /\b(?:reject|resolve)\s*\(/u

/** One finding: where it is and what to do about it. */
const finding = (rule, file, line, message) => ({ rule, file, line, message })

/** True when a line is commented out, so documented examples are not reported. */
const isComment = (line) => {
  const trimmed = line.trimStart()
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')
}

/** Rule 1: arrow shorthand returning a void expression. */
const checkVoidArrow = (file, lines) => {
  const findings = []
  lines.forEach((line, index) => {
    if (isComment(line) || !VOID_ARROW.test(line) || !SETTLE_CALL.test(line)) return
    findings.push(
      finding(
        'void-arrow-shorthand',
        file,
        index + 1,
        'Arrow shorthand returns a void expression. Use a braced body with explicit reject/resolve calls.',
      ),
    )
  })
  return findings
}

/**
 * True when `line` writes through a computed key equal to `key`.
 *
 * String scanning rather than a per-key `RegExp`: building a pattern from a loop
 * variable is a non-literal `RegExp` construction, which the rules this script
 * enforces (and Codacy) reject.
 */
const writesWithKey = (line, key) => {
  const needle = `[${key}]`
  let from = 0
  for (;;) {
    const at = line.indexOf(needle, from)
    if (at === -1) return false
    const after = line.slice(at + needle.length).trimStart()
    if (after.startsWith('=') || after.startsWith('??=')) return true
    from = at + needle.length
  }
}

/** Rule 2: a key destructured from `Object.entries` assigned as a computed key. */
const checkWireDerivedObjectKey = (file, lines) => {
  const findings = []
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines.at(index)
    if (isComment(header)) continue
    if (header === undefined) continue
    const loop = header.match(ENTRIES_LOOP)
    if (loop === null) continue
    const key = loop[1]
    const windowEnd = Math.min(lines.length, index + OBJECT_ENTRIES_WINDOW)
    for (let cursor = index + 1; cursor < windowEnd; cursor += 1) {
      const candidate = lines.at(cursor)
      if (candidate === undefined || isComment(candidate)) continue
      if (!writesWithKey(candidate, key)) continue
      findings.push(
        finding(
          'wire-derived-object-key',
          file,
          cursor + 1,
          `Computed key \`${key}\` comes from Object.entries(…). Use Object.fromEntries, Headers.set, or a flat name/value list.`,
        ),
      )
      break
    }
  }
  return findings
}

/** Rule 3: HTTP client called with a URL template containing request data. */
const checkRequestUrl = (file, lines) => {
  const findings = []
  lines.forEach((line, index) => {
    if (isComment(line) || !HTTP_CLIENT_CALL.test(line)) return
    // The argument may span lines; look at this line and the next two.
    const call = lines.slice(index, index + 3).join('\n')
    if (!call.includes('${')) return
    if (!REQUEST_DERIVED.test(call)) return
    findings.push(
      finding(
        'request-url-to-http-client',
        file,
        index + 1,
        'HTTP client URL interpolates request-derived data. Pass constant host/port plus a path instead.',
      ),
    )
  })
  return findings
}

/** Every rule, so the self-test and the scan stay in step by construction. */
const RULES = [
  { id: 'void-arrow-shorthand', check: checkVoidArrow },
  { id: 'wire-derived-object-key', check: checkWireDerivedObjectKey },
  { id: 'request-url-to-http-client', check: checkRequestUrl },
]

/** Walks the scan roots and returns every file that should be inspected. */
const collectFiles = async () => {
  const files = []
  const walk = async (directory) => {
    let dir
    try {
      // `opendirSync` yields Dirents, so the walk never re-names a directory
      // through a computed string path — the sanctioned shape for this
      // (LESSON-063).
      dir = opendirSync(directory)
    } catch {
      return
    }
    // `for await` closes the directory handle when it finishes or exits early.
    for await (const entry of dir) {
      if (entry.isDirectory()) {
        if (SKIP_DIRECTORIES.has(entry.name)) continue
        await walk(join(directory, entry.name))
        continue
      }
      if (!entry.isFile()) continue
      if (!SCAN_EXTENSIONS.has(extname(entry.name))) continue
      const absolute = join(directory, entry.name)
      const relativePath = relative(REPO_ROOT, absolute).replaceAll('\\', '/')
      if (SKIP_PATH_FRAGMENTS.some((fragment) => relativePath.includes(fragment))) continue
      files.push(relativePath)
    }
  }
  for (const root of SCAN_ROOTS) await walk(join(REPO_ROOT, root))
  return files.sort()
}

/** Scans the repository and prints one line per finding. */
const scan = async (changedOnly) => {
  const changed = changedOnly ? await collectChangedLines() : null
  if (changedOnly && changed === null) return
  const files = await collectFiles()
  const findings = []
  for (const file of files) {
    const allowed = changed?.get(file)
    if (changed !== null && allowed === undefined) continue
    // Dynamic path read through the reviewed helper (LESSON-063).
    const lines = (await readTextFile(join(REPO_ROOT, file))).split('\n')
    for (const rule of RULES) {
      for (const entry of rule.check(file, lines)) {
        if (allowed !== undefined && !allowed.has(entry.line)) continue
        findings.push(entry)
      }
    }
  }
  if (findings.length === 0) {
    const scope = changedOnly ? `changed lines against ${BASE_REF}` : `${files.length} file(s)`
    console.log(`✓ No static-analysis hotspots in ${scope}`)
    return 0
  }
  for (const entry of findings) {
    console.error(`${entry.file}:${entry.line}  [${entry.rule}] ${entry.message}`)
  }
  console.error(
    `\n${findings.length} hotspot(s). See agents-docs/GIT-WORKFLOW.md (Codacy merge gate) and LESSON-071.`,
  )
  return 1
}

/**
 * Parses the `+c,d` half of a `@@ -a,b +c,d @@` header.
 *
 * String arithmetic rather than a grouped-optional regex: that shape is reported
 * as a potentially super-linear expression, and the format is simple enough to
 * split. A missing `,d` means one line, per the unified diff format.
 */
const parseHunkRange = (header) => {
  const plus = header.indexOf(' +')
  if (plus === -1) return null
  const end = header.indexOf(' @@', plus)
  const range = header.slice(plus + 2, end === -1 ? undefined : end)
  const [startText, countText] = range.split(',')
  const start = Number(startText)
  if (!Number.isFinite(start)) return null
  const count = countText === undefined ? 1 : Number(countText)
  if (!Number.isFinite(count)) return null
  return { start, count }
}

/**
 * Added line numbers per file, relative to {@link BASE_REF}.
 *
 * Codacy reports *new* issues: a change is blocked by what it introduces, not by
 * the backlog it inherits. `--changed` mirrors that, so the guard can be wired
 * into the gate while the pre-existing instances stay a recorded follow-up
 * rather than a wall of red on every unrelated PR.
 *
 * The working tree is diffed against the base (not `base...HEAD`) so staged,
 * uncommitted changes are covered by the pre-commit gate as well as a clean CI
 * checkout. A zero-context diff is parsed for `@@ -a,b +c,d @@` hunks: lines
 * `c … c+d-1` are the added ones. A file with no hunk (deleted) contributes
 * nothing.
 */
const collectChangedLines = async () => {
  let diff
  try {
    const result = await execFileAsync(
      'git',
      // Working tree against the base, not `BASE...HEAD`: pre-commit runs on
      // staged changes that have no commit yet, and a diff of commits alone
      // would report nothing and pass everything (LESSON-046).
      ['diff', '--unified=0', '--no-color', BASE_REF],
      { cwd: REPO_ROOT, maxBuffer: 32 * 1024 * 1024 },
    )
    diff = result.stdout
  } catch (error) {
    console.error(`✗ could not diff against ${BASE_REF}: ${error.message}`)
    process.exitCode = 1
    return null
  }
  const changed = new Map()
  let currentFile = null
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length)
      if (!changed.has(currentFile)) changed.set(currentFile, new Set())
      continue
    }
    if (currentFile === null || !line.startsWith('@@')) continue
    const hunk = parseHunkRange(line)
    if (hunk === null) continue
    const lines = changed.get(currentFile)
    for (let offset = 0; offset < hunk.count; offset += 1) lines.add(hunk.start + offset)
  }
  return changed
}

/**
 * Samples that must and must not match each rule.
 *
 * A detector regex that stops matching passes every scan silently. These pairs
 * are the guard against that, and they run in the gate before the scan. Each
 * sample is a snippet (newlines allowed) so the multi-line rule gets a real
 * input rather than one line at a time.
 */
const SELF_TEST_SAMPLES = [
  {
    rule: 'void-arrow-shorthand',
    flagged: ['server.close((error) => (error ? reject(error) : resolve()));'],
    benign: [
      'const doubled = values.map((value) => value * 2);',
      'run(() => { settle(); });',
      'const label = items.map((item) => (item.ok ? "yes" : "no"));',
    ],
  },
  {
    rule: 'wire-derived-object-key',
    flagged: [
      [
        'for (const [name, value] of Object.entries(request.headers)) {',
        '  if (skip(name)) continue;',
        '  forwarded[name] = value;',
        '}',
      ].join('\n'),
    ],
    benign: [
      [
        'for (const [name, value] of Object.entries(request.headers)) {',
        '  forwarded.set(name, value);',
        '}',
      ].join('\n'),
    ],
  },
  {
    rule: 'request-url-to-http-client',
    flagged: ['const upstream = await fetch(`${BASE}${url.pathname}${url.search}`);'],
    benign: [
      "const health = await fetch('/healthz');",
      'const response = await httpRequest({ hostname: HOST, port: PORT, path: url.pathname });',
      'const local = await fetch(`${BASE}/manifest.json`);',
    ],
  },
]

/** Runs every sample through its rule and reports mismatches. */
const selfTest = () => {
  const failures = []
  for (const sample of SELF_TEST_SAMPLES) {
    const rule = RULES.find((entry) => entry.id === sample.rule)
    if (rule === undefined) {
      failures.push(`unknown rule in self-test: ${sample.rule}`)
      continue
    }
    for (const flagged of sample.flagged) {
      if (rule.check('sample', flagged.split('\n')).length === 0) {
        failures.push(`${sample.rule}: detector does not flag its own sample: ${flagged}`)
      }
    }
    for (const benign of sample.benign) {
      if (rule.check('sample', benign.split('\n')).length > 0) {
        failures.push(`${sample.rule}: detector flags a benign sample: ${benign}`)
      }
    }
  }
  if (failures.length === 0) {
    console.log(`✓ Hotspot detectors self-test passed (${RULES.length} rules)`)
    return 0
  }
  for (const failure of failures) console.error(`✗ ${failure}`)
  return 1
}

const main = async () => {
  if (process.argv.includes('--self-test')) {
    process.exitCode = selfTest()
    return
  }
  // `--all` audits the existing backlog; the gate uses `--changed` so a PR is
  // answerable only for what it introduces, exactly like the Codacy check.
  process.exitCode = await scan(!process.argv.includes('--all'))
}

await main()
