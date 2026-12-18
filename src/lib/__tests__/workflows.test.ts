import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { parse } from 'yaml'

type Workflow = ReturnType<typeof parse>

/**
 * Load and parse a workflow YAML file from the .github/workflows directory.
 * Shared by all workflow test suites to avoid duplicated loading logic.
 */
const loadWorkflow = (fileName: string): Workflow => {
  const workflowPath = join(process.cwd(), '.github/workflows', fileName)
  const workflowContent = readFileSync(workflowPath, 'utf-8')
  return parse(workflowContent)
}

/**
 * Assert that a workflow declares exactly the expected top-level permissions.
 * Shared by all workflow suites to avoid duplicated permission assertions.
 */
const expectWorkflowPermissions = (workflow: Workflow, expected: object): void => {
  expect(workflow.permissions).toEqual(expected)
}

describe('GitHub Actions Workflows', () => {
  describe('Dependabot Auto-Merge Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('dependabot-auto-merge.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('Dependabot Auto-Merge')
    })

    it('should trigger on pull_request events', () => {
      expect(workflow.on).toBe('pull_request')
    })

    it('should have proper permissions', () => {
      expectWorkflowPermissions(workflow, { contents: 'read' })
    })

    it('should have auto-merge job with label requirement', () => {
      const job = workflow.jobs['auto-merge']
      expect(job).toBeDefined()
      expect(job.if).toContain('automerge')
      expect(job.if).toContain('labels')
    })

    it('should only trigger for the dependabot bot', () => {
      const job = workflow.jobs['auto-merge']
      expect(job.if).toContain('dependabot[bot]')
      expect(job.if).not.toContain('google-labs-jules[bot]')
    })

    it('should run on ubuntu-latest with timeout', () => {
      const job = workflow.jobs['auto-merge']
      expect(job['runs-on']).toBe('ubuntu-latest')
      expect(job['timeout-minutes']).toBe(5)
    })

    it('should have proper permissions for PR operations', () => {
      const job = workflow.jobs['auto-merge']
      expect(job.permissions).toEqual({
        'pull-requests': 'write',
        contents: 'write'
      })
    })

    it('should approve and enable auto-merge', () => {
      const job = workflow.jobs['auto-merge']
      const step = job.steps[0]
      expect(step.name).toBe('Approve and enable auto-merge')
      expect(step.run).toContain('gh pr review --approve')
      expect(step.run).toContain('gh pr merge --auto --squash')
    })
  })

  describe('CI Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('ci-and-labels.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('CI')
    })

    it('should trigger on push and pull_request events', () => {
      expect(workflow.on).toHaveProperty('push')
      expect(workflow.on).toHaveProperty('pull_request')
    })

    it('should have concurrency settings', () => {
      expect(workflow.concurrency).toBeDefined()
      expect(workflow.concurrency.group).toContain('ci-')
      expect(workflow.concurrency['cancel-in-progress']).toBe(true)
    })

    it('should have proper permissions', () => {
      expectWorkflowPermissions(workflow, { contents: 'read' })
    })

    it('should have required jobs', () => {
      expect(workflow.jobs).toHaveProperty('changes')
      expect(workflow.jobs).toHaveProperty('quality-gate')
      expect(workflow.jobs).toHaveProperty('unit-tests')
      expect(workflow.jobs).toHaveProperty('e2e-tests')
      expect(workflow.jobs).toHaveProperty('build')
      expect(workflow.jobs).toHaveProperty('coverage')
    })

    it('should have proper job dependencies', () => {
      const qualityGate = workflow.jobs['quality-gate']
      expect(qualityGate.needs).toContain('changes')

      const unitTests = workflow.jobs['unit-tests']
      expect(unitTests.needs).toContain('changes')

      const e2eTests = workflow.jobs['e2e-tests']
      expect(e2eTests.needs).toContain('changes')
      expect(e2eTests.needs).toContain('unit-tests')
    })

    it('should have proper timeouts', () => {
      const jobs = workflow.jobs
      expect(jobs['changes']['timeout-minutes']).toBe(10)
      // Structural changes run the full Playwright suite inside Quality Gate (Plan 256).
      expect(jobs['quality-gate']['timeout-minutes']).toBe(55)
      expect(jobs['unit-tests']['timeout-minutes']).toBe(15)
      // The nightly sweep runs all four Playwright projects (two of them on
      // WebKit) and takes ~31 minutes healthy (plans/149); #1260 raised the
      // ceiling to 55 so one flaky retry wave cannot cancel the sweep.
      expect(jobs['e2e-tests']['timeout-minutes']).toBe(55)
      expect(jobs['build']['timeout-minutes']).toBe(15)
      expect(jobs['coverage']['timeout-minutes']).toBe(20)
    })

    it('should keep PR E2E on Chromium and sweep every project nightly', () => {
      const steps = workflow.jobs['e2e-tests'].steps
      const install = steps.find((step: { name?: string }) =>
        step.name?.startsWith('Install Playwright browsers')
      ) as { run: string }
      const runTests = steps.find((step: { name?: string }) => step.name === 'Run E2E tests') as {
        run: string
      }

      // Splitting on `else` yields the sweep branch and the default branch.
      // `condition` is everything before `then` (only the first segment has one);
      // `command` is the first line that is neither the condition nor `fi`.
      const condition = (block: string): string => block.split('then')[0].trim()
      const command = (block: string): string =>
        block
          .split('\n')
          .map((line) => line.trim())
          .find((line) => line.length > 0 && !line.startsWith('if [') && line !== 'fi') ?? ''

      // The exact condition matters, in both blocks: substring checks let a
      // sweep that also runs on pushes (`… || event_name == "push"`) pass, and
      // a Chromium-only sweep passes `toContain('pnpm run test:e2e')` because
      // `--project=chromium` is a prefix of it (plans/149).
      const SWEEP_CONDITION =
        'if [ "${{ github.event_name }}" = "schedule" ] || [ "${{ github.event_name }}" = "workflow_dispatch" ];'

      const [sweepInstall, defaultInstall] = install.run.split('else')
      expect(condition(sweepInstall)).toBe(SWEEP_CONDITION)
      expect(command(sweepInstall)).toBe('pnpm exec playwright install --with-deps chromium webkit')
      expect(command(defaultInstall)).toBe('pnpm exec playwright install --with-deps chromium')

      const [sweepRun, defaultRun] = runTests.run.split('else')
      expect(condition(sweepRun)).toBe(SWEEP_CONDITION)
      expect(command(sweepRun)).toBe('pnpm run test:e2e')
      expect(command(defaultRun)).toBe('pnpm run test:e2e --project=chromium')
    })

    it('should not let a skipped dependency silence the nightly E2E sweep', () => {
      const e2eTests = workflow.jobs['e2e-tests']
      const unitTests = workflow.jobs['unit-tests']

      // GitHub skips a job whose needed job was skipped, unless that job uses a
      // status function. `unit-tests` therefore has to run on schedule for the
      // nightly E2E to run at all — excluding schedule there is exactly what
      // made the sweep a no-op until plans/149.
      expect(String(e2eTests.needs)).toContain('unit-tests')
      expect(String(unitTests.if)).not.toContain("event_name != 'schedule'")
      expect(String(unitTests.if)).toContain("needs.changes.outputs.any_code == 'true'")

      // The other dependency must run on schedule too (it has no `if` guard).
      expect(String(workflow.jobs['changes'].if ?? '')).not.toContain('schedule')
    })

    it('should treat every path as changed on scheduled and manual runs', () => {
      const changes = workflow.jobs['changes']
      const steps = changes.steps as Array<{ id?: string; if?: string; run?: string }>
      const forced = steps.find((step) => step.id === 'forced')
      expect(forced).toBeDefined()

      // A nightly or manual dispatch has no diff to filter, so its scope must not
      // depend on the filter's fallback (list every file) reporting work: when it
      // resolves to `false`, `unit-tests` is skipped and `e2e-tests` follows it
      // into silence — the no-op that hid the nightly for weeks (plans/149).
      expect(String(forced?.if)).toBe(
        "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'"
      )

      // Pull requests and pushes keep their real diff — forcing them would run the
      // full four-project sweep on every frontend PR (plans/149 §5.3).
      expect(String(forced?.if)).not.toContain('pull_request')
      expect(String(forced?.if)).not.toContain('push')

      const outputs = ['frontend', 'tooling', 'any_code']

      // Every output must actually be forced, not just the one a test happens to
      // name: dropping an emission silently restores the filter's value there.
      for (const output of outputs) {
        expect(String(forced?.run)).toContain(`${output}=true`)
      }

      // Order matters as much as presence: in an `||` chain the first non-empty
      // term wins, so a forced term placed after the filter — or after the
      // diff-API default — would never apply, yet a `toContain` check passes.
      for (const output of outputs) {
        const terms = String(changes.outputs[output])
          .replace(/^\$\{\{|\}\}$/g, '')
          .split('||')
          .map((term) => term.trim())

        expect(terms).toEqual([
          `steps.forced.outputs.${output}`,
          `steps.filter.outputs.${output}`,
          `steps.default.outputs.${output}`,
        ])
      }
    })
  })

  describe('YAML Lint Workflow', () => {
    it('should match the verify.sh CI-parity yamllint invocation', () => {
      const workflow = loadWorkflow('yaml-lint.yml')
      const runStep = workflow.jobs.yamllint.steps.find(
        (step: { name?: string; run?: string }) =>
          step.name === 'Run yamllint'
      ) as { run: string }
      expect(runStep).toBeDefined()

      // Extract the -d config argument (single- or double-quoted),
      // tolerating the \ line-continuation in the run block.
      const configMatch = runStep.run.match(/-d[\\\s]*["']([^"']+)["']/)
      expect(configMatch).not.toBeNull()
      const ciConfig = configMatch?.[1] ?? ''
      expect(ciConfig).toContain('line-length: {max: 120}')

      // verify.sh must run the exact same config and target.
      const verifyPath = join(process.cwd(), 'scripts/verify.sh')
      const verifyContent = readFileSync(verifyPath, 'utf-8')
      expect(verifyContent).toContain('YAML Lint (CI parity)')
      expect(verifyContent).toContain(ciConfig)
      expect(verifyContent).toContain('.github/')
    })
  })

  describe('Security Scan Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('security-scan.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('Security Scan')
    })

    it('should trigger on push, pull_request, schedule, and workflow_dispatch', () => {
      expect(workflow.on).toHaveProperty('push')
      expect(workflow.on).toHaveProperty('pull_request')
      expect(workflow.on).toHaveProperty('schedule')
      expect(workflow.on).toHaveProperty('workflow_dispatch')
    })

    it('should have proper permissions', () => {
      // Least privilege: security-events:write is scoped to the three
      // SARIF-uploading jobs, not the workflow level (zizmor
      // overly-broad-permissions remediation, plans/228 follow-up).
      expectWorkflowPermissions(workflow, { contents: 'read' })
    })

    it('should scope security-events:write to SARIF-uploading jobs', () => {
      for (const name of ['shellcheck-security', 'trivy-fs', 'iac-scan']) {
        expect(workflow.jobs[name].permissions).toEqual({
          contents: 'read',
          'security-events': 'write'
        })
      }
    })

    it('should have security scanning jobs', () => {
      expect(workflow.jobs).toHaveProperty('shellcheck-security')
      expect(workflow.jobs).toHaveProperty('trivy-fs')
    })

    it('should have proper job names', () => {
      const shellcheck = workflow.jobs['shellcheck-security']
      expect(shellcheck.name).toBe('Shell Script Security Analysis')

      const trivy = workflow.jobs['trivy-fs']
      expect(trivy.name).toBe('Trivy Filesystem Security Scan')
    })
  })

  describe('Cleanup Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('cleanup.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('Automated Cleanup')
    })

    it('should run on schedule and be manually dispatchable', () => {
      expect(workflow.on).toHaveProperty('schedule')
      expect(workflow.on).toHaveProperty('workflow_dispatch')
    })

    it('should have proper permissions', () => {
      // Least privilege: PR write is scoped to detect-unused (the only job
      // that creates a PR), not the workflow level (zizmor remediation).
      expectWorkflowPermissions(workflow, { contents: 'read' })
    })

    it('should scope pull-requests:write to the PR-creating job', () => {
      expect(workflow.jobs['detect-unused'].permissions).toEqual({
        contents: 'write',
        'pull-requests': 'write'
      })
    })

    it('should have a detect-unused job with timeout', () => {
      const job = workflow.jobs['detect-unused']
      expect(job).toBeDefined()
      expect(job['timeout-minutes']).toBe(15)
    })

    it('should have all jobs with explicit timeouts', () => {
      const jobs = workflow.jobs as Record<string, Record<string, unknown>>
      for (const [name, job] of Object.entries(jobs)) {
        expect(job['timeout-minutes'], `job ${name}`).toBeDefined()
      }
    })
  })

  describe('Stale Issues Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('stale.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('Stale Issues and PRs')
    })

    it('should run on a daily schedule', () => {
      expect(workflow.on).toHaveProperty('schedule')
      expect(workflow.on.schedule[0].cron).toBe('0 0 * * *')
    })

    it('should have proper permissions', () => {
      expectWorkflowPermissions(workflow, {
        contents: 'write',
        issues: 'write',
        'pull-requests': 'write'
      })
    })

    it('should use actions/stale with a timeout', () => {
      const job = workflow.jobs.stale
      expect(job).toBeDefined()
      expect(job['timeout-minutes']).toBe(15)
      const step = job.steps[0]
      expect(step.uses).toContain('actions/stale')
    })
  })

  describe('Labeler Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('labeler.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('Pull Request Labeler')
    })

    it('should trigger on pull_request_target events', () => {
      expect(workflow.on).toHaveProperty('pull_request_target')
      const types = workflow.on.pull_request_target.types
      expect(types).toContain('opened')
      expect(types).toContain('synchronize')
    })

    it('should have proper permissions', () => {
      expectWorkflowPermissions(workflow, {
        contents: 'read',
        'pull-requests': 'write'
      })
    })

    it('should use actions/labeler', () => {
      const job = workflow.jobs.labeler
      expect(job).toBeDefined()
      const labelerStep = job.steps.find((step: { uses?: string }) =>
        step.uses?.includes('actions/labeler')
      )
      expect(labelerStep).toBeDefined()
    })
  })

  describe('PR Merge-State Diagnoser Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('pr-merge-state-diagnoser.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('PR Merge-State Diagnoser')
    })

    it('should trigger on pull_request events with lifecycle types', () => {
      expect(workflow.on).toHaveProperty('pull_request')
      const types = workflow.on.pull_request.types
      expect(types).toContain('opened')
      expect(types).toContain('reopened')
      expect(types).toContain('synchronize')
      expect(types).toContain('ready_for_review')
    })

    it('should have proper permissions', () => {
      expectWorkflowPermissions(workflow, {
        contents: 'read',
        'pull-requests': 'write'
      })
    })

    it('should have a diagnose job with explicit timeout', () => {
      const job = workflow.jobs.diagnose
      expect(job).toBeDefined()
      expect(job['timeout-minutes']).toBe(5)
      expect(job['runs-on']).toBe('ubuntu-latest')
    })

    it('should pin the checkout action to a commit SHA', () => {
      const job = workflow.jobs.diagnose
      const checkout = job.steps[0]
      expect(checkout.uses).toMatch(/^actions\/checkout@[0-9a-f]{40}$/)
    })

    it('should invoke the shared diagnosis script with env inputs', () => {
      const job = workflow.jobs.diagnose
      const run = job.steps.find(
        (step: { name?: string }) =>
          step.name === 'Diagnose and comment'
      )
      expect(run).toBeDefined()
      expect(run.run).toBe('./scripts/diagnose-merge-state.sh')
      expect(run.env).toMatchObject({
        GH_REPO: '${{ github.repository }}',
        PR_NUMBER: '${{ github.event.pull_request.number }}',
        BASE_REF: '${{ github.event.pull_request.base.ref }}'
      })
    })

    it('should mark the diagnose step as informational (continue-on-error)', () => {
      const job = workflow.jobs.diagnose
      const run = job.steps.find(
        (step: { name?: string }) =>
          step.name === 'Diagnose and comment'
      )
      expect(run['continue-on-error']).toBe(true)
    })

    it('should ship a shellcheck-clean shared script', () => {
      const scriptPath = join(process.cwd(), 'scripts/diagnose-merge-state.sh')
      expect(existsSync(scriptPath)).toBe(true)
      const content = readFileSync(scriptPath, 'utf-8')
      expect(content).toContain('blocked-pr-diagnoser')
      expect(content).toContain('GH_REPO:?')
    })

    it('should ship a BATS regression suite for the shared script', () => {
      const batsPath = join(process.cwd(), 'tests/diagnose-merge-state.bats')
      expect(existsSync(batsPath)).toBe(true)
      const content = readFileSync(batsPath, 'utf-8')
      expect(content).toContain('diagnose-merge-state.sh')
      expect(content).toContain('load helpers/mock-gh')
      expect(content).toContain('@test')

      // The mocked-gh harness lives in the shared helper.
      const helperPath = join(process.cwd(), 'tests/helpers/mock-gh.bash')
      expect(existsSync(helperPath)).toBe(true)
      const helper = readFileSync(helperPath, 'utf-8')
      expect(helper).toContain('export -f gh')
      expect(helper).toContain('mock_gh_setup')
    })

    it('should run the BATS suite and lint from verify.sh', () => {
      const verifyPath = join(process.cwd(), 'scripts/verify.sh')
      expect(existsSync(verifyPath)).toBe(true)
      const content = readFileSync(verifyPath, 'utf-8')
      expect(content).toContain('Shell Tests (BATS)')
      expect(content).toContain('bats tests/')
      expect(content).toContain('Shell Lint (BATS)')
      expect(content).toContain('Shell Lint (CI parity)')
      expect(content).toContain('check-unassigned-uppercase')
      expect(content).toContain('lib/run-check.sh')
    })

    it('should ship the shared run_check library with BATS coverage', () => {
      const libPath = join(process.cwd(), 'scripts/lib/run-check.sh')
      expect(existsSync(libPath)).toBe(true)
      expect(readFileSync(libPath, 'utf-8')).toContain('run_check()')

      const batsPath = join(process.cwd(), 'tests/verify-run-check.bats')
      expect(existsSync(batsPath)).toBe(true)
      const batsContent = readFileSync(batsPath, 'utf-8')
      expect(batsContent).toContain('run_check')
      // End-to-end gate tests cover both the pass and fail exit paths.
      expect(batsContent).toContain('verify.sh exits 1')
      expect(batsContent).toContain('verify.sh exits 0')
    })

    it('should document the BATS conventions in tests/README.md', () => {
      const readmePath = join(process.cwd(), 'tests/README.md')
      expect(existsSync(readmePath)).toBe(true)
      const content = readFileSync(readmePath, 'utf-8')
      expect(content).toContain('bats_require_minimum_version')
      expect(content).toContain('run !')
      expect(content).toContain('mock-gh')
    })

    it('should ship a BATS suite for the SHA-pinning validator', () => {
      const scriptPath = join(
        process.cwd(),
        'scripts/validate-github-actions-shas.sh'
      )
      const script = readFileSync(scriptPath, 'utf-8')
      // Testable via a WORKFLOWS_DIR override and fixed placeholder
      // back-reference (group 2 in the alternation).
      expect(script).toContain('WORKFLOWS_DIR')
      expect(script).toContain('\\2{4}')

      const batsPath = join(process.cwd(), 'tests/validate-gha-shas.bats')
      expect(existsSync(batsPath)).toBe(true)
      const batsContent = readFileSync(batsPath, 'utf-8')
      expect(batsContent).toContain('rejects repeating 8-char block')
      expect(batsContent).toContain('WORKFLOWS_DIR')
      expect(batsContent).toContain('inline comment')
    })

    it('should document the shared shell libraries in scripts/lib/README.md', () => {
      const readmePath = join(process.cwd(), 'scripts/lib/README.md')
      expect(existsSync(readmePath)).toBe(true)
      const content = readFileSync(readmePath, 'utf-8')
      expect(content).toContain('run-check.sh')
      expect(content).toContain('lint_cache.sh')
      expect(content).toContain('source-path=scripts')
    })


    it('should install bats on CI quality-gate runners', () => {
      const workflow = loadWorkflow('ci-and-labels.yml')
      const gateSteps = workflow.jobs['quality-gate'].steps as Array<{
        name?: string
        run?: string
      }>
      const installStep = gateSteps.find((step) =>
        (step.name ?? '').toLowerCase().includes('bats')
      )
      expect(installStep).toBeDefined()
      expect(installStep?.run).toContain('apt-get install -y bats')
    })
  })

  describe('Commit Lint Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('commitlint.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('Commit Lint')
    })

    it('should keep commit-range linting on push and pull_request', () => {
      expect(workflow.on).toHaveProperty('push')
      expect(workflow.on).toHaveProperty('pull_request')
      expect(workflow.on.push.branches).toContain('main')
      const steps = workflow.jobs.commitlint.steps as Array<{
        uses?: string
        with?: { configFile?: string }
      }>
      const commitlint = steps.find((step) =>
        step.uses?.startsWith('wagoid/commitlint-github-action@')
      )
      expect(commitlint).toBeDefined()
      expect(commitlint?.with?.configFile).toBe('commitlint.config.cjs')
    })
  })

  describe('PR Squash Header Workflow', () => {
    let workflow: Workflow

    beforeAll(() => {
      workflow = loadWorkflow('pr-squash-header.yml')
    })

    it('should be valid YAML', () => {
      expect(workflow).toBeDefined()
      expect(workflow.name).toBe('PR Squash Header')
    })

    it('should run on every pull_request event that can change the title', () => {
      // A title edit must re-run the check on its own (no push involved), and
      // synchronize keeps the check present on every later head commit.
      const trigger = workflow.on as { pull_request: { types: string[] } }
      expect([...trigger.pull_request.types].sort()).toEqual([
        'edited',
        'opened',
        'reopened',
        'synchronize'
      ])
    })

    it('should not skip any pull request via paths-ignore', () => {
      // A docs-only pull request still produces a squash commit on main, so
      // its title must be checked too (Issue #1393).
      const trigger = workflow.on as { pull_request: Record<string, unknown> }
      expect(trigger.pull_request['paths-ignore']).toBeUndefined()
    })

    it('should have proper permissions and concurrency', () => {
      expectWorkflowPermissions(workflow, { contents: 'read' })
      expect(workflow.concurrency.group).toContain('github.workflow')
      expect(workflow.concurrency['cancel-in-progress']).toBe(true)
    })

    it('should run the check script with the title passed as data', () => {
      const steps = workflow.jobs['squash-header'].steps as Array<{
        name?: string
        run?: string
        env?: Record<string, string>
      }>
      const check = steps.find(
        (step) => step.name === 'Check projected squash header'
      )
      expect(check).toBeDefined()
      expect(check?.run).toBe('node scripts/check-squash-header.mjs')
      // Untrusted titles reach the script as environment variables, never
      // interpolated into the shell command.
      expect(check?.env?.PR_TITLE).toBe('${{ github.event.pull_request.title }}')
      expect(check?.env?.PR_NUMBER).toBe('${{ github.event.pull_request.number }}')
      expect(check?.run).not.toContain('${{')
    })

    it('should reference an existing check script and commitlint config', () => {
      expect(existsSync(join(process.cwd(), 'scripts/check-squash-header.mjs'))).toBe(
        true
      )
      expect(existsSync(join(process.cwd(), 'commitlint.config.cjs'))).toBe(true)
    })
  })

  describe('Workflow Template', () => {
    it('should have a valid CI template with matching properties file', () => {
      const templatePath = join(
        process.cwd(),
        '.github/workflow-templates/ci.yml'
      )
      expect(existsSync(templatePath)).toBe(true)
      const template = parse(readFileSync(templatePath, 'utf-8'))
      expect(template).toBeDefined()
      expect(template.name).toBe('CI')
      expect(template.jobs).toHaveProperty('quality-gate')
      expect(template.jobs).toHaveProperty('unit-tests')
      expect(template.jobs).toHaveProperty('build')

      const propertiesPath = join(
        process.cwd(),
        '.github/workflow-templates/ci.properties.json'
      )
      const properties = JSON.parse(
        readFileSync(propertiesPath, 'utf-8')
      ) as { name: string; description: string }
      expect(properties.name).toBe('CI Pipeline')
      expect(properties.description.length).toBeGreaterThan(0)
    })

    it('should have a valid dependabot-auto-merge template with properties file', () => {
      const templatePath = join(
        process.cwd(),
        '.github/workflow-templates/dependabot-auto-merge.yml'
      )
      expect(existsSync(templatePath)).toBe(true)
      const template = parse(readFileSync(templatePath, 'utf-8'))
      expect(template).toBeDefined()
      expect(template.name).toBe('Dependabot Auto-Merge')

      const job = template.jobs['auto-merge']
      expect(job).toBeDefined()
      expect(job.if).toContain('automerge')

      const propertiesPath = join(
        process.cwd(),
        '.github/workflow-templates/dependabot-auto-merge.properties.json'
      )
      const properties = JSON.parse(
        readFileSync(propertiesPath, 'utf-8')
      ) as { name: string; description: string }
      expect(properties.name).toBe('Dependabot Auto-Merge')
      expect(properties.description.length).toBeGreaterThan(0)
    })

    it('should have a valid security-scan template with properties file', () => {
      const templatePath = join(
        process.cwd(),
        '.github/workflow-templates/security-scan.yml'
      )
      expect(existsSync(templatePath)).toBe(true)
      const template = parse(readFileSync(templatePath, 'utf-8'))
      expect(template).toBeDefined()
      expect(template.name).toBe('Security Scan')
      expect(template.jobs).toHaveProperty('shellcheck')
      expect(template.jobs).toHaveProperty('secret-detection')
      expect(template.jobs).toHaveProperty('trivy-fs')

      const propertiesPath = join(
        process.cwd(),
        '.github/workflow-templates/security-scan.properties.json'
      )
      const properties = JSON.parse(
        readFileSync(propertiesPath, 'utf-8')
      ) as { name: string; description: string }
      expect(properties.name).toBe('Security Scan')
      expect(properties.description.length).toBeGreaterThan(0)
    })
  })

  describe('Shell test coverage', () => {
    const scriptsWithBats: Array<{
      script: string
      batsFile: string
      batsContent: string[]
    }> = [
      {
        script: 'setup-skills.sh',
        batsFile: 'setup-skills.bats',
        batsContent: ['setup-skills.sh', 'symlink_strategy']
      },
      {
        script: 'install-hooks.sh',
        batsFile: 'install-hooks.bats',
        batsContent: ['install-hooks.sh', 'pre-commit', 'commit-msg']
      },
      {
        script: 'validate-skills.sh',
        batsFile: 'validate-skills.bats',
        batsContent: ['validate-skills.sh', 'agent-surface.py']
      },
      {
        script: 'self-fix-loop.sh',
        batsFile: 'self-fix-loop.bats',
        batsContent: ['self-fix-loop.sh', '--help', 'json_get_failed_checks']
      }
    ]

    it.each(scriptsWithBats)(
      'should have BATS tests for $script',
      ({ batsFile, batsContent }) => {
        const batsPath = join(process.cwd(), 'tests', batsFile)
        expect(existsSync(batsPath)).toBe(true)
        const content = readFileSync(batsPath, 'utf-8')
        for (const expected of batsContent) {
          expect(content).toContain(expected)
        }
      }
    )

    it.each(scriptsWithBats)(
      'should have REPO_ROOT override in $script',
      ({ script }) => {
        const scriptPath = join(process.cwd(), 'scripts', script)
        const content = readFileSync(scriptPath, 'utf-8')
        expect(content).toContain('${REPO_ROOT:-')
      }
    )
  })
})