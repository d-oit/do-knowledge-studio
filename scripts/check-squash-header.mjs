#!/usr/bin/env node
// Check the squash-merge header a pull request will produce (Issue #1393).
//
// GitHub's squash merge turns a pull request into a single commit on the
// target branch whose subject is the PR title followed by an " (#<number>)"
// suffix. That commit does not exist while the PR is open, so commit-range
// linting passes a PR whose projected squash header violates
// commitlint.config.cjs — the violation only surfaces on main after the
// merge, where retrying cannot rewrite the subject (main run 50124843308
// rejected #1392's 137-character header after its PR run had passed).
//
// This script projects the exact header GitHub will create and lints it
// against the SAME commitlint config the main-branch push lint enforces,
// while the title can still be edited.
//
// Untrusted input never reaches a shell: the title and number arrive as
// environment variables and are passed to commitlint's programmatic API as
// data. The same @commitlint/lint + @commitlint/load stack backs
// wagoid/commitlint-github-action v6, so both lints agree by construction.
//
// Exit codes:
//   0  the projected squash header satisfies the config
//   1  the projected squash header violates the config
//   2  usage or configuration error (missing inputs, unloadable config) —
//      fail closed: an unknown state must never read as a pass
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import load from '@commitlint/load'
import lint from '@commitlint/lint'

const EXIT_OK = 0
const EXIT_VIOLATION = 1
const EXIT_USAGE = 2

const PR_TITLE_VAR = 'PR_TITLE'
const PR_NUMBER_VAR = 'PR_NUMBER'

// GitHub appends the pull request number to the title as ` (#N)`; when the
// title already ends with that exact suffix it is not appended a second
// time (docs.github.com: "Configuring commit merging for pull requests").
const SUFFIX_TEMPLATE = ' (#'

const CONFIG_FILE = 'commitlint.config.cjs'

const describeError = (error) => (error instanceof Error ? error.message : String(error))

export const projectSquashHeader = (title, prNumber) => {
  if (title.endsWith(`(#${prNumber})`)) {
    return title
  }
  return `${title}${SUFFIX_TEMPLATE}${prNumber})`
}

const headerMaxLength = (rules) => {
  const rule = rules['header-max-length']
  if (!Array.isArray(rule) || rule[0] !== 2 || typeof rule[2] !== 'number') {
    // The limit is disabled or malformed; the lint outcome still governs.
    return null
  }
  return rule[2]
}

export const lintSquashHeader = async ({ title, prNumber, cwd }) => {
  const header = projectSquashHeader(title, prNumber)
  const config = await load(undefined, { cwd })
  const outcome = await lint(header, config.rules, {
    parserOpts: config.parserPreset?.parserOpts,
    plugins: config.plugins,
    ignores: config.ignores,
    defaultIgnores: config.defaultIgnores,
  })
  return {
    ok: outcome.valid,
    header,
    length: header.length,
    limit: headerMaxLength(config.rules),
    errors: outcome.errors,
    warnings: outcome.warnings,
  }
}

const describeOutcome = ({ header, length, limit, errors, warnings }) => {
  const budget = limit === null ? `${length} chars` : `${length}/${limit} chars`
  const lines = [`  projected header (${budget}): ${JSON.stringify(header)}`]
  for (const finding of errors) {
    lines.push(`  ✖ ${finding.name}: ${finding.message}`)
  }
  for (const finding of warnings) {
    lines.push(`  ⚠ ${finding.name}: ${finding.message}`)
  }
  return lines
}

const parsePrNumber = (raw) => {
  if (raw === undefined || raw === '') {
    return { error: `${PR_NUMBER_VAR} is required (set it to the pull-request number)` }
  }
  if (!/^\d+$/.test(raw)) {
    return { error: `${PR_NUMBER_VAR} must be a pull-request number, got ${JSON.stringify(raw)}` }
  }
  return { value: raw }
}

const run = async (env) => {
  // Destructured literal keys: untrusted input reaches the check as data,
  // never through a computed member access or shell interpolation.
  const { PR_TITLE: title, PR_NUMBER: rawNumber, REPO_ROOT: repoRootOverride } = env
  if (title === undefined || title === '') {
    return { code: EXIT_USAGE, message: `${PR_TITLE_VAR} is required (set it to the pull-request title)` }
  }
  const number = parsePrNumber(rawNumber)
  if (number.error !== undefined) {
    return { code: EXIT_USAGE, message: number.error }
  }

  const repoRoot = repoRootOverride || resolve(dirname(fileURLToPath(import.meta.url)), '..')
  // No existsSync pre-check: a missing or broken config makes load() throw,
  // which the catch below reports as the same fail-closed usage error.

  let outcome
  try {
    outcome = await lintSquashHeader({ title, prNumber: number.value, cwd: repoRoot })
  } catch (error) {
    return { code: EXIT_USAGE, message: `unable to lint against ${CONFIG_FILE}: ${describeError(error)}` }
  }

  if (!outcome.ok) {
    return {
      code: EXIT_VIOLATION,
      message: [
        `✖ Projected squash-merge header violates ${CONFIG_FILE}`,
        ...describeOutcome(outcome),
        'Squash-merging would create this commit subject on the base branch;',
        'shorten or reword the pull-request title so the projected header passes.',
      ].join('\n'),
    }
  }
  return {
    code: EXIT_OK,
    message: [`✓ Projected squash-merge header passes ${CONFIG_FILE}`, ...describeOutcome(outcome)].join('\n'),
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (isMain) {
  const outcome = await run(process.env)
  if (outcome.message !== undefined) {
    const stream = outcome.code === EXIT_OK ? process.stdout : process.stderr
    stream.write(`${outcome.message}\n`)
  }
  process.exit(outcome.code)
}
