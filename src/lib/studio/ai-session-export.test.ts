import { describe, it, expect } from 'vitest'
import {
  AI_SESSION_EXPORT_FORMAT,
  AI_SESSION_EXPORT_VERSION,
  buildSessionExport,
  sessionToJson,
  sessionToMarkdown,
} from './ai-session-export'
import { AI_SESSION_SCHEMA_VERSION, type AiSession, type AiTurn } from './ai-session-types'

const makeTurn = (overrides: Partial<AiTurn> = {}): AiTurn => ({
  id: 't1',
  role: 'user',
  content: 'Hello',
  timestamp: '2026-12-26T10:00:00.000Z',
  ...overrides,
})

const makeSession = (overrides: Partial<AiSession> = {}): AiSession => ({
  descriptor: {
    id: 'session-1',
    title: 'My research thread',
    createdAt: '2026-12-26T09:00:00.000Z',
    updatedAt: '2026-12-26T10:00:00.000Z',
    turnCount: 2,
    schemaVersion: AI_SESSION_SCHEMA_VERSION,
  },
  turns: [
    makeTurn({ id: 't1', role: 'user', content: 'What is TRIZ?' }),
    makeTurn({
      id: 't2',
      role: 'assistant',
      content: 'TRIZ is a problem-solving methodology.',
      timestamp: '2026-12-26T10:00:05.000Z',
      replyMeta: { provider: 'openrouter', requestedTarget: 'openrouter/auto' },
    }),
  ],
  ...overrides,
})

describe('sessionToJson', () => {
  it('produces parseable JSON with a format marker and version', () => {
    const raw = sessionToJson(makeSession())
    const parsed = JSON.parse(raw) as Record<string, unknown>
    expect(parsed.format).toBe(AI_SESSION_EXPORT_FORMAT)
    expect(parsed.formatVersion).toBe(AI_SESSION_EXPORT_VERSION)
    expect(typeof parsed.exportedAt).toBe('string')
  })

  it('round-trips the descriptor and turns', () => {
    const session = makeSession()
    const parsed = JSON.parse(sessionToJson(session)) as { session: AiSession }
    expect(parsed.session.descriptor.id).toBe('session-1')
    expect(parsed.session.descriptor.title).toBe('My research thread')
    expect(parsed.session.turns).toHaveLength(2)
    expect(parsed.session.turns[1]?.content).toBe('TRIZ is a problem-solving methodology.')
    expect(parsed.session.turns[1]?.replyMeta?.provider).toBe('openrouter')
  })

  it('never includes provider secrets or API keys', () => {
    const raw = sessionToJson(makeSession())
    expect(raw).not.toMatch(/apiKey|secret|token|password/i)
  })
})

describe('sessionToMarkdown', () => {
  it('renders the title as a top-level heading', () => {
    const md = sessionToMarkdown(makeSession())
    expect(md).toContain('# My research thread')
  })

  it('renders each turn with a role heading and its content', () => {
    const md = sessionToMarkdown(makeSession())
    expect(md).toContain('What is TRIZ?')
    expect(md).toContain('TRIZ is a problem-solving methodology.')
    // Two turns => two role sections.
    expect(md.match(/^## /gm)).toHaveLength(2)
  })

  it('labels user and assistant turns distinctly', () => {
    const md = sessionToMarkdown(makeSession())
    const userHeading = md.split('\n').find((l) => l.startsWith('## ') && l.includes('What') === false)
    expect(md).toMatch(/## .+/)
    expect(userHeading).toBeDefined()
    expect(md.toLowerCase()).toContain('you')
    expect(md.toLowerCase()).toContain('assistant')
  })

  it('includes provider attribution for assistant turns when present', () => {
    const md = sessionToMarkdown(makeSession())
    expect(md).toContain('openrouter')
  })

  it('handles a session with no turns', () => {
    const md = sessionToMarkdown(makeSession({ turns: [], descriptor: { ...makeSession().descriptor, turnCount: 0 } }))
    expect(md).toContain('# My research thread')
  })
})

describe('buildSessionExport', () => {
  it('builds a JSON export with a .json filename and JSON mime type', () => {
    const out = buildSessionExport(makeSession(), 'json')
    expect(out.filename).toMatch(/\.json$/)
    expect(out.mimeType).toBe('application/json')
    expect(() => JSON.parse(out.content)).not.toThrow()
  })

  it('builds a Markdown export with a .md filename and Markdown mime type', () => {
    const out = buildSessionExport(makeSession(), 'markdown')
    expect(out.filename).toMatch(/\.md$/)
    expect(out.mimeType).toBe('text/markdown')
    expect(out.content).toContain('# My research thread')
  })

  it('slugifies the title into the filename', () => {
    const out = buildSessionExport(makeSession(), 'json')
    expect(out.filename).toContain('my-research-thread')
    expect(out.filename).not.toContain(' ')
  })

  it('falls back to a generic slug for an empty title', () => {
    const session = makeSession()
    session.descriptor.title = '   '
    const out = buildSessionExport(session, 'json')
    expect(out.filename).toMatch(/ai-session.*\.json$/)
  })
})
