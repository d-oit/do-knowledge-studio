/**
 * ADR and plan-reference consistency checks shared with
 * scripts/check-doc-consistency.mjs (Issue #1042, Plans 236/249).
 *
 * Three guard families live here because they all read plans/ as a database:
 *
 * - ADR register: every record on disk needs a row in one of the two
 *   plans/INDEX.md register tables, each row must point at its own file, and
 *   each row's status word must agree with the record's own status line.
 * - Plan file references: every plan file the INDEX names must exist.
 * - PRODUCT.md feature status: every ADR cited from the "## Feature status"
 *   section must exist, and the bullet's claim must not contradict the
 *   record's status. Plan 236 found at-rest encryption documented as a
 *   prototype weeks after ADR 048 marked it implemented while this guard
 *   stayed green, so the section is now cross-checked, not merely prose.
 *
 * All index-derived paths are validated (shape, containment, symlink refusal)
 * before a read through `readTextFile`, mirroring the caller's lesson-link
 * handling for `security/detect-non-literal-fs-filename`.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readTextFile } from './read-text.mjs'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const ADR_DIR_ROOT = resolve(REPO_ROOT, 'plans/ADRs')
const ADR_INDEX_PATH_PATTERN = /^plans\/ADRs\/\d{2,3}-[A-Za-z0-9][A-Za-z0-9_.-]*\.md$/
const isWithin = (base, candidate) => candidate === base || candidate.startsWith(base + sep)

const resolveAdrPath = (repoRelative) => {
  if (typeof repoRelative !== 'string' || repoRelative.includes('\0')) return null
  if (!ADR_INDEX_PATH_PATTERN.test(repoRelative)) return null
  const resolved = resolve(REPO_ROOT, repoRelative)
  return isWithin(ADR_DIR_ROOT, resolved) ? resolved : null
}

// Records use three header styles (`**Status**: X`, `- Status: X`, and a
// `## Status` section), so all three are read; only the leading word is compared,
// because the prose after it legitimately differs between a one-line index row
// and the record.
export const adrStatusLine = (text) =>
  text.match(/^\*\*Status\*\*:\s*(.+)$/m)?.[1] ??
  text.match(/^-\s*Status:\s*(.+)$/m)?.[1] ??
  text.match(/^## Status\s*\n+(.+)$/m)?.[1] ??
  null

export const statusWord = (value) => value.replace(/[*`]/g, '').match(/^[A-Za-z]+/)?.[0].toLowerCase() ?? ''

/**
 * @param {{ fail: (message: string) => void }} helpers `fail` reports drift and
 *   sets the caller's exit code, so every family can accumulate failures.
 */
export const checkAdrAndPlanConsistency = async ({ fail }) => {
  // --- ADR register consistency ---------------------------------------------------
  // The register is two hand-maintained tables split at the 2026-07-25
  // reconciliation, and both drift the moment an ADR is written and the table
  // is not touched — Plan 222 found 041–057 missing and Plan 226 found 029–038
  // plus the whole pre-reconciliation era. Every record on disk therefore needs
  // a row; there is no floor to hide behind.
  const ADR_REGISTER_HEADINGS = [
    '## ADRs before the 2026-07-25 reconciliation',
    '## ADRs recorded since the 2026-07-25 reconciliation',
  ]
  // Two-digit numbers are accepted because ADR 06 predates the three-digit scheme
  // and coexists with ADR 006; the row number is normalised before comparison.
  const ADR_ROW_PATTERN = /^\|\s*(\d{2,3})\s*\|.*\|\s*([^|]+?)\s*\|\s*(plans\/ADRs\/[^|\s]+\.md)\s*\|$/
  const planIndex = readFileSync(resolve(REPO_ROOT, 'plans/INDEX.md'), 'utf8')
  const adrFiles = readdirSync(ADR_DIR_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .filter((file) => /^\d+-[^/]+\.md$/.test(file))
  const adrNumber = (file) => String(Number.parseInt(file, 10)).padStart(3, '0')
  const registered = new Set()
  for (const heading of ADR_REGISTER_HEADINGS) {
    const registerStart = planIndex.indexOf(heading)
    if (registerStart === -1) {
      fail(`plans/INDEX.md is missing the ADR register heading: ${heading}`)
      continue
    }
    const registerEnd = planIndex.indexOf('\n## ', registerStart + heading.length)
    const register = planIndex.slice(registerStart, registerEnd === -1 ? undefined : registerEnd)
    for (const line of register.split('\n')) {
      const row = line.match(ADR_ROW_PATTERN)
      if (row === null) continue
      const [, number, status, path] = row
      const file = path.slice('plans/ADRs/'.length)
      if (!adrFiles.includes(file)) {
        fail(`plans/INDEX.md ADR register points at a missing file: ${path}`)
        continue
      }
      if (registered.has(file)) fail(`plans/INDEX.md registers ${path} twice`)
      registered.add(file)
      const normalised = String(Number(number)).padStart(3, '0')
      if (normalised !== adrNumber(file)) {
        fail(`plans/INDEX.md registers ADR ${number} against a different-numbered file: ${path}`)
        continue
      }
      const resolvedAdr = resolveAdrPath(path)
      const ownStatus = resolvedAdr === null ? null : adrStatusLine(await readTextFile(resolvedAdr))
      if (resolvedAdr === null) {
        fail(`plans/INDEX.md ADR register has a malformed or escaping path: ${path}`)
      } else if (ownStatus === null) {
        fail(`plans/ADRs/${file} has no "**Status**:" or "- Status:" line`)
      } else if (statusWord(ownStatus) !== statusWord(status)) {
        fail(
          `plans/INDEX.md calls ADR ${number} "${statusWord(status)}" but the record says "${statusWord(ownStatus)}"`,
        )
      }
    }
  }
  for (const file of adrFiles) {
    if (!registered.has(file)) fail(`plans/ADRs/${file} has no row in the plans/INDEX.md ADR register`)
  }

  // --- Plan file references -------------------------------------------------------
  // The index names a plan file for every landed row; a row pointing at a deleted
  // or renamed plan reads as delivered work nobody can inspect. Both forms count:
  // `plans/NNN-slug.md` in table cells and prose, and `NNN-slug.md` as a link
  // target written relative to `plans/`.
  const planFiles = new Set(readdirSync(resolve(REPO_ROOT, 'plans')).filter((file) => file.endsWith('.md')))
  for (const match of planIndex.matchAll(/plans\/(\d+-[A-Za-z0-9._-]+\.md)/g)) {
    if (!planFiles.has(match[1])) {
      fail(`plans/INDEX.md references a missing plan file: plans/${match[1]}`)
    }
  }
  for (const match of planIndex.matchAll(/\]\((\d+-[A-Za-z0-9._-]+\.md)\)/g)) {
    if (!planFiles.has(match[1])) {
      fail(`plans/INDEX.md links to a missing plan file: ${match[1]}`)
    }
  }

  // --- PRODUCT.md feature status vs ADR statuses -----------------------------------
  // Only claims with a known status vocabulary are compared, so an ordinary
  // prose mention ("ADR 052 review") cannot false-positive. A bullet whose
  // bold lead calls the feature unshipped while its cited record says
  // implemented (and the mirror image) is exactly the Plan 236 drift.
  const FEATURE_STATUS_HEADING = '## Feature status'
  const CLAIM_WORDS = {
    unshipped: ['prototype', 'proposed', 'planned'],
    shipped: ['implemented', 'shipped', 'live'],
  }
  const ADR_SHIPPED_STATUSES = ['accepted', 'implemented']
  const ADR_NOT_SHIPPED_STATUSES = ['rejected', 'superseded', 'proposed']
  const KNOWN_ADR_STATUSES = new Set([...ADR_SHIPPED_STATUSES, ...ADR_NOT_SHIPPED_STATUSES])
  const product = readFileSync(resolve(REPO_ROOT, 'PRODUCT.md'), 'utf8')
  const featureStart = product.indexOf(FEATURE_STATUS_HEADING)
  if (featureStart === -1) {
    fail('PRODUCT.md is missing the "## Feature status" section')
    return
  }
  const featureEnd = product.indexOf('\n## ', featureStart + FEATURE_STATUS_HEADING.length)
  const section = product.slice(featureStart, featureEnd === -1 ? undefined : featureEnd)
  for (const line of section.split('\n')) {
    if (!/^- /.test(line)) continue
    const claim = line.match(/^- \*\*([A-Za-z]+)/)?.[1]?.toLowerCase() ?? null
    // One pass over the citations so each optional inline status word
    // (`ADR 048 Accepted`) is paired with its own citation — a line citing
    // two ADRs must compare each word against its own record.
    for (const match of line.matchAll(/ADR (\d{2,3})(?:\s+([A-Za-z]+))?/g)) {
      const number = String(Number(match[1])).padStart(3, '0')
      const file = adrFiles.find((candidate) => adrNumber(candidate) === number)
      if (file === undefined) {
        fail(`PRODUCT.md feature status cites a missing ADR: ADR ${match[1]}`)
        continue
      }
      const status = statusWord(adrStatusLine(await readTextFile(resolve(ADR_DIR_ROOT, file))) ?? '')
      if (status === '') {
        fail(`plans/ADRs/${file} has no "**Status**:" or "- Status:" line`)
        continue
      }
      if (claim !== null && CLAIM_WORDS.unshipped.includes(claim) && ADR_SHIPPED_STATUSES.includes(status)) {
        fail(`PRODUCT.md feature status says "${claim}" but ADR ${match[1]} says "${status}" (plans/ADRs/${file})`)
      }
      if (claim !== null && CLAIM_WORDS.shipped.includes(claim) && ADR_NOT_SHIPPED_STATUSES.includes(status)) {
        fail(`PRODUCT.md feature status says "${claim}" but ADR ${match[1]} says "${status}" (plans/ADRs/${file})`)
      }
      const inlineWord = statusWord(match[2] ?? '')
      if (KNOWN_ADR_STATUSES.has(inlineWord) && inlineWord !== status) {
        fail(`PRODUCT.md feature status calls ADR ${match[1]} "${inlineWord}" but the record says "${status}"`)
      }
    }
  }
}
