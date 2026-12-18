import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { parse } from 'yaml'

/**
 * Behavioral tests for the dedup-issues triage workflow (#1384).
 *
 * The github-script step bodies are extracted from the committed YAML and
 * executed against a mocked GitHub client, so the tests exercise the exact
 * code the scheduled job runs — a regression cannot drift away from what is
 * shipped the way a parallel reimplementation could.
 */

const loadWorkflow = (fileName: string): ReturnType<typeof parse> =>
  parse(readFileSync(join(process.cwd(), '.github/workflows', fileName), 'utf-8'))

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor

type Call = { ns: string; op: string; args: Record<string, unknown> }
type Handler = (args: Record<string, unknown>) => unknown

const daysAgoIso = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

/** Paginated list handler: one fixture array per page, page 1 by default. */
const paged = (pages: unknown[][]): Handler => async (args) => ({
  data: pages[((args.page as number) ?? 1) - 1] ?? [],
})

interface HarnessConfig {
  duplicateIssues: unknown[]
  events: unknown[][]
  comments: unknown[][]
  issueReactions: unknown[][]
  noticeReactions?: unknown[][]
  issueGet?: unknown
  failReactions?: boolean
}

const buildHarness = (config: HarnessConfig) => {
  const calls: Call[] = []
  const outputs: Record<string, string> = {}
  const endpoint = (ns: string, op: string, handler: Handler): Handler => async (args) => {
    calls.push({ ns, op, args })
    return handler(args)
  }
  const noticeReactions = config.noticeReactions ?? [[]]
  const issueGet =
    config.issueGet ?? {
      state: 'open',
      labels: [{ name: 'duplicate' }],
    }

  const github = {
    rest: {
      issues: {
        listForRepo: endpoint('issues', 'listForRepo', paged([config.duplicateIssues])),
        listEvents: endpoint('issues', 'listEvents', paged(config.events)),
        listComments: endpoint('issues', 'listComments', paged(config.comments)),
        get: endpoint('issues', 'get', () => ({ data: issueGet })),
        createComment: endpoint('issues', 'createComment', () => ({ data: {} })),
        update: endpoint('issues', 'update', () => ({ data: {} })),
        addLabels: endpoint('issues', 'addLabels', () => ({ data: {} })),
      },
      reactions: {
        listForIssue: endpoint('reactions', 'listForIssue', async (args) => {
          if (config.failReactions) throw new Error('boom')
          return paged(config.issueReactions)(args)
        }),
        listForIssueComment: endpoint('reactions', 'listForIssueComment', paged(noticeReactions)),
      },
      // Present so a reintroduced PR-close path is *recorded*, not crashed
      // around: the tests assert zero recorded pulls.* calls.
      pulls: {
        get: endpoint('pulls', 'get', () => ({ data: { state: 'open' } })),
        update: endpoint('pulls', 'update', () => ({ data: {} })),
      },
    },
  }
  const context = { repo: { owner: 'test-org', repo: 'test-repo' } }
  const core = {
    info: () => {},
    warning: () => {},
    error: () => {},
    setOutput: (name: string, value: string) => {
      outputs[name] = value
    },
  }
  return { github, context, core, calls, outputs }
}

const runScript = async (
  script: string,
  github: unknown,
  context: unknown,
  core: unknown,
  env?: Record<string, string>,
): Promise<void> => {
  // The detect-job script reads env vars; shadow the real process object.
  const fn = new AsyncFunction('github', 'context', 'core', 'process', script)
  await fn(github, context, core, { env: { ...env } })
}

const callsTo = (calls: Call[], ns: string, op: string): Call[] =>
  calls.filter((call) => call.ns === ns && call.op === op)

const duplicateIssue = (number: number): Record<string, unknown> => ({
  number,
  state: 'open',
  labels: [{ name: 'duplicate' }],
})

const botNotice = (daysAgo: number): Record<string, unknown> => ({
  id: 555,
  user: { type: 'Bot' },
  body: `👋 This looks like a duplicate of #5.\n\n⏳ This issue will be **auto-closed in 3 days** unless you react with 👎 to dispute.`,
  created_at: daysAgoIso(daysAgo),
})

describe('dedup-issues workflow', () => {
  let workflow: ReturnType<typeof parse>
  let autoCloseScript: string
  let noticeScript: string
  let ruleScript: string

  beforeAll(() => {
    workflow = loadWorkflow('dedup-issues.yml')
    const autoCloseStep = workflow.jobs['auto-close'].steps[0] as {
      with: { script: string }
    }
    autoCloseScript = autoCloseStep.with.script
    const steps = workflow.jobs['dedup'].steps as Array<{
      name?: string
      with?: { script?: string }
    }>
    const noticeStep = steps.find((step) => step.name === 'Label and comment if duplicate')
    noticeScript = noticeStep?.with?.script ?? ''
    const ruleStep = steps.find((step) => step.name === 'Rule-based title similarity check')
    ruleScript = ruleStep?.with?.script ?? ''
  })

  describe('auto-close job safety rules', () => {
    it('closes an undisputed eligible issue exactly once and never touches PRs', async () => {
      const { github, context, core, calls } = buildHarness({
        // One eligible issue plus a PR row that must be skipped outright.
        duplicateIssues: [duplicateIssue(7), { number: 12, pull_request: { url: 'x' } }],
        events: [[
          { event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) },
          // The former cross-reference close path's input: a PR that also
          // implements another issue must stay open.
          { event: 'cross-referenced', source: { issue: { number: 99, pull_request: { url: 'y' } } } },
        ]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
      })

      await runScript(autoCloseScript, github, context, core)

      const updates = callsTo(calls, 'issues', 'update')
      expect(updates).toHaveLength(1)
      expect(updates[0].args).toMatchObject({ issue_number: 7, state: 'closed', state_reason: 'not_planned' })
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(1)
      expect(callsTo(calls, 'pulls', 'get')).toHaveLength(0)
      expect(callsTo(calls, 'pulls', 'update')).toHaveLength(0)
    })

    it('keeps the issue open when a dispute reaction sits on page two', async () => {
      const firstPage = Array.from({ length: 100 }, () => ({ content: '+1' }))
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [[botNotice(5)]],
        issueReactions: [firstPage, [{ content: '-1' }]],
      })

      await runScript(autoCloseScript, github, context, core)

      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(0)
    })

    it('keeps the issue open when the notice itself is disputed', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
        noticeReactions: [[{ content: '-1' }]],
      })

      await runScript(autoCloseScript, github, context, core)

      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(0)
    })

    it('starts a fresh three-day window after a relabel instead of reusing an expired notice', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[
          { event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) },
          { event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(1) },
        ]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
      })

      await runScript(autoCloseScript, github, context, core)

      // The only notice predates the current cycle: evidence unavailable,
      // state unchanged.
      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(0)
    })

    it('leaves the state unchanged when no grace notice exists', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [[]],
        issueReactions: [[]],
      })

      await runScript(autoCloseScript, github, context, core)

      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
    })

    it('leaves the state unchanged when an API call fails mid-check', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7), duplicateIssue(8)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
        failReactions: true,
      })

      await runScript(autoCloseScript, github, context, core)

      // The error is contained per issue: no write happens for either.
      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(0)
    })

    it('rechecks state and label immediately before writing', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
        // Closed concurrently between the listing and the write.
        issueGet: { state: 'closed', labels: [{ name: 'duplicate' }] },
      })

      await runScript(autoCloseScript, github, context, core)

      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(0)
    })

    it('rechecks the label and skips when it was removed mid-run', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
        issueGet: { state: 'open', labels: [] },
      })

      await runScript(autoCloseScript, github, context, core)

      expect(callsTo(calls, 'issues', 'update')).toHaveLength(0)
    })

    it('finds a grace notice on page two of the comments', async () => {
      const filler = Array.from({ length: 100 }, (_, i) => ({
        id: i,
        user: { type: 'User' },
        body: 'regular comment',
        created_at: daysAgoIso(6),
      }))
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [duplicateIssue(7)],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) }]],
        comments: [filler, [botNotice(5)]],
        issueReactions: [[]],
      })

      await runScript(autoCloseScript, github, context, core)

      expect(callsTo(calls, 'issues', 'update')).toHaveLength(1)
      expect(callsTo(calls, 'reactions', 'listForIssueComment')).toHaveLength(1)
    })
  })

  describe('detect-job notice cycle', () => {
    it('posts a fresh notice after a reopen so a new window starts', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [],
        events: [[
          { event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(5) },
          { event: 'reopened', created_at: daysAgoIso(1) },
        ]],
        comments: [[botNotice(5)]],
        issueReactions: [[]],
      })

      await runScript(noticeScript, github, context, core, {
        CANONICAL: '5',
        METHOD: 'llm',
        ISSUE_NUMBER: '7',
      })

      expect(callsTo(calls, 'issues', 'addLabels')).toHaveLength(1)
      const comments = callsTo(calls, 'issues', 'createComment')
      expect(comments).toHaveLength(1)
      expect(comments[0].args).toMatchObject({ issue_number: 7 })
      expect(String(comments[0].args.body)).toContain('duplicate of #5')
    })

    it('does not double-post when the current cycle already has its notice', async () => {
      const { github, context, core, calls } = buildHarness({
        duplicateIssues: [],
        events: [[{ event: 'labeled', label: { name: 'duplicate' }, created_at: daysAgoIso(1) }]],
        comments: [[botNotice(0)]],
        issueReactions: [[]],
      })

      await runScript(noticeScript, github, context, core, {
        CANONICAL: '5',
        METHOD: 'llm',
        ISSUE_NUMBER: '7',
      })

      expect(callsTo(calls, 'issues', 'addLabels')).toHaveLength(1)
      expect(callsTo(calls, 'issues', 'createComment')).toHaveLength(0)
    })
  })

  describe('rule-based similarity fallback', () => {
    it('detects a word-order-swapped duplicate via jaccard similarity', async () => {
      // Only jaccard crosses the 0.4 bar for this pair (word-order swap:
      // levenshtein ~0, no shared >3-char keywords) — a regression that
      // breaks the jaccard term must fail here (PR #1405 review thread).
      const { github, context, core, outputs } = buildHarness({
        duplicateIssues: [{ number: 5, title: 'now the ui fix later', body: '', labels: [] }],
        events: [[]],
        comments: [[]],
        issueReactions: [[]],
        issueGet: { title: 'fix the ui now', body: '', labels: [] },
      })

      await runScript(ruleScript, github, context, core, { ISSUE_NUMBER: '7' })

      expect(outputs.duplicate_of).toBe('5')
    })
  })

  describe('workflow structure invariants', () => {
    it('grants the auto-close job only issues:write', () => {
      expect(workflow.jobs['auto-close'].permissions).toEqual({ issues: 'write' })
    })

    it('keeps workflow-level permissions unchanged', () => {
      expect(workflow.permissions).toEqual({ models: 'read' })
    })

    it('keeps every pull-requests grant out of the auto-close job', () => {
      const job = workflow.jobs['auto-close'] as unknown as Record<string, unknown>
      expect(JSON.stringify(job)).not.toContain('pull-requests')
    })

    it('ships an auto-close script that never calls the pulls API', () => {
      // Scoped to real API access: a stray mention of "pulls" in a comment
      // must not satisfy this check, and the harness records even swallowed
      // calls, so a reintroduced close loop fails the behavioral test above.
      expect(autoCloseScript).not.toMatch(/rest\.pulls\./)
    })

    it('paginates reactions, notices and events', () => {
      for (const needle of ['listForIssueComment', 'per_page: PER_PAGE', 'page += 1']) {
        expect(autoCloseScript).toContain(needle)
      }
    })
  })
})
