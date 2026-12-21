/**
 * Cross-language parity for the SKILL.md description budget (plan 264 #27).
 *
 * The 300-char rule used to be a literal in `dks-cli` and another literal in
 * `scripts/agent-surface.py`, with no test tying them together. Both sides now
 * read one shared config file; this suite proves the TS and Python validators
 * agree on the value and at the boundary (exactly at the limit passes, one
 * over fails).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import * as core from '../packages/dks-core/src/index.js'
import { nodeFsPort } from '../packages/dks-cli/src/fs-port.js'
import { skillsValidateData } from '../packages/dks-cli/src/commands/skills.js'

const SHARED_RULES_PATH = 'packages/dks-core/src/skill-rules.json'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const readPythonBudget = (): number => {
  const script = [
    'import importlib.util, sys',
    'from pathlib import Path',
    'sys.path.insert(0, "scripts")',
    'spec = importlib.util.spec_from_file_location("agent_surface", "scripts/agent-surface.py")',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'print(module.skill_description_max_chars(Path(".")))',
  ].join('\n')
  const result = spawnSync('python3', ['-c', script], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(result.stderr || `python3 exited with ${String(result.status)}`)
  }
  return Number(result.stdout.trim())
}

const writeSkillFixture = (descriptionLength: number): string => {
  const root = mkdtempSync(join(tmpdir(), 'dks-skill-budget-'))
  tempDirs.push(root)
  const skillDir = join(root, '.agents', 'skills', 'sample')
  mkdirSync(skillDir, { recursive: true })
  const description = 'x'.repeat(descriptionLength)
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---\nname: sample\ndescription: "${description}"\n---\n\nBody long enough to pass the minimum length check.\n`,
    'utf8',
  )
  return root
}

const pythonErrorsFor = (root: string): string[] => {
  const script = [
    'import importlib.util, sys',
    'from pathlib import Path',
    'sys.path.insert(0, "scripts")',
    'spec = importlib.util.spec_from_file_location("agent_surface", "scripts/agent-surface.py")',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'for error in module.validate_skill_frontmatter(Path(sys.argv[1])):',
    '    print(error)',
  ].join('\n')
  const result = spawnSync('python3', ['-c', script, root], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(result.stderr || `python3 exited with ${String(result.status)}`)
  }
  return result.stdout.split('\n').filter((line) => line.length > 0)
}

describe('SKILL.md description budget', () => {
  it('is read by dks-cli, dks-core and agent-surface.py from one shared config file', () => {
    const shared = JSON.parse(readFileSync(SHARED_RULES_PATH, 'utf8')) as { descriptionMaxChars: number }
    expect(core.SKILL_DESCRIPTION_MAX_CHARS).toBe(shared.descriptionMaxChars)
    expect(readPythonBudget()).toBe(shared.descriptionMaxChars)
  })

  it('accepts exactly the shared limit in both validators and rejects one character more', async () => {
    const max = core.SKILL_DESCRIPTION_MAX_CHARS
    const atLimit = writeSkillFixture(max)
    const overLimit = writeSkillFixture(max + 1)

    const tsAtLimit = await skillsValidateData(nodeFsPort, atLimit, 'sample')
    const tsOverLimit = await skillsValidateData(nodeFsPort, overLimit, 'sample')
    expect(tsAtLimit.results.at(0)?.findings).toEqual([])
    expect(tsOverLimit.results.at(0)?.findings.some((finding) => finding.includes('description is'))).toBe(true)

    expect(pythonErrorsFor(atLimit)).toEqual([])
    expect(pythonErrorsFor(overLimit).some((error) => error.includes('description is'))).toBe(true)
  })
})
