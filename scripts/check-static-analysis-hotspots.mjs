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
import { readdir, readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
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

/** HTTP clients whose first argument is a URL (rule 3). */
const HTTP_CLIENTS = ['fetch', 'httpRequest', 'http.request', 'https.request', 'axios', 'got']

/** Identifiers that mark an interpolated value as request-derived (rule 3). */
const REQUEST_DERIVED = /(?:^|[^.\w])(request|req|params|query|searchParams|headers|url)\s*[.[]/u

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

/** Rule 2: a key destructured from `Object.entries` assigned as a computed key. */
const checkWireDerivedObjectKey = (file, lines) => {
  const findings = []
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index]
    if (isComment(header)) continue
    const loop = header.match(ENTRIES_LOOP)
    if (loop === null) continue
    const key = loop[1]
    const windowEnd = Math.min(lines.length, index + OBJECT_ENTRIES_WINDOW)
    for (let cursor = index + 1; cursor < windowEnd; cursor += 1) {
      const candidate = lines[cursor]
      if (isComment(candidate)) continue
      // `bag[name] = …` / `bag[name] ??= …` with the loop's own key variable.
      const write = new RegExp(`\\b\\w+\\[\\s*${key}\\s*\\]\\s*(?:\\?\\?)?=`, 'u')
      if (!write.test(candidate)) continue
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
  const clientPattern = new RegExp(`\\b(?:${HTTP_CLIENTS.map((c) => c.replace('.', '\\.')).join('|')})\\s*\\(`, 'u')
  lines.forEach((line, index) => {
    if (isComment(line) || !clientPattern.test(line)) return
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
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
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
    const lines = (await readFile(join(REPO_ROOT, file), 'utf8')).split('\n')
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
    const hunk = line.match(/\+(\d+)(?:,(\d+))?/u)
    if (hunk === null) continue
    const start = Number(hunk[1])
    const count = hunk[2] === undefined ? 1 : Number(hunk[2])
    const lines = changed.get(currentFile)
    for (let offset = 0; offset < count; offset += 1) lines.add(start + offset)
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
