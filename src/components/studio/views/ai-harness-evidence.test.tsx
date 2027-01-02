import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import type { Entity } from '@/lib/studio/types'
import { buildRetrievalTrace, citationTokenFor, type RetrievalTrace } from '@/lib/ai/retrieval-trace'
import { AiAnswerContent, AiAnswerEvidence } from './ai-harness-evidence'

const entity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Project Atlas',
  type: 'project',
  description: 'Atlas release notes',
  content: 'Atlas ships the retrieval trace to the evidence drawer.',
  tags: ['atlas'],
  links: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const traceFor = (entities: Entity[], maxResults = 5, overrides: Partial<RetrievalTrace> = {}): RetrievalTrace => {
  const trace = buildRetrievalTrace({
    query: 'atlas',
    retrieval: 'lexical',
    servedSignal: 'lexical',
    entities,
    claims: [],
    results: entities.map((item, index) => ({
      id: item.id,
      type: 'entity' as const,
      name: item.name,
      snippet: item.content.slice(0, 40),
      score: 12 - index,
    })),
    maxResults,
    maxSnippetLength: 200,
  })
  return { ...trace, ...overrides }
}

const TOKEN = citationTokenFor('entity', 'e1')

describe('AiAnswerContent', () => {
  it('renders the answer as text when the turn has no trace', () => {
    render(<AiAnswerContent content="Plain answer with dks:deadbeef." />)
    expect(screen.getByText(/Plain answer with dks:deadbeef\./)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('renders a resolved token as a citation button that navigates to its source', () => {
    const onNavigateSource = vi.fn()
    const trace = traceFor([entity()])
    render(
      <AiAnswerContent
        content={`Project Atlas ships traces [${TOKEN}].`}
        trace={trace}
        onNavigateSource={onNavigateSource}
      />,
    )

    const marker = screen.getByRole('button', { name: 'Citation Project Atlas. Open the retrieved source.' })
    // Navigation, not prose: the raw token is not rendered as text.
    expect(screen.queryByText(new RegExp(TOKEN))).not.toBeInTheDocument()

    fireEvent.click(marker)
    expect(onNavigateSource).toHaveBeenCalledTimes(1)
    expect(onNavigateSource.mock.calls[0]?.[0]).toMatchObject({ entityId: 'e1', token: TOKEN })
  })

  it('flags an invented token instead of linking it', () => {
    const trace = traceFor([entity()])
    render(<AiAnswerContent content={'Atlas [dks:deadbeef].'} trace={trace} />)

    const marker = screen.getByRole('note', { name: /Unsupported citation: dks:deadbeef/ })
    expect(marker).toHaveTextContent('dks:deadbeef')
    expect(marker).toHaveTextContent('Not retrieved this turn')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('flags a source that was deleted after retrieval as stale', () => {
    const trace = traceFor([entity()])
    render(
      <AiAnswerContent
        content={`Gone [${TOKEN}]`}
        trace={trace}
        availableEntityIds={new Set(['e-other'])}
      />,
    )
    expect(screen.getByRole('note')).toHaveTextContent('Source was deleted')
  })

  it('flags a token whose source never reached the prompt', () => {
    const trace = traceFor([entity(), entity({ id: 'e2', name: 'Other', content: 'other' })], 1)
    const excluded = citationTokenFor('entity', 'e2')
    render(<AiAnswerContent content={`Also ${excluded}.`} trace={trace} />)
    expect(screen.getByRole('note')).toHaveTextContent('Retrieved but not sent to the model')
  })
})

describe('AiAnswerEvidence', () => {
  it('renders nothing when the turn carries no retrieval record', () => {
    const { container } = render(<AiAnswerEvidence content="Answer" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('summarizes retrieved and cited sources and lists each with provenance', () => {
    const handleNavigate = vi.fn()
    const entities = [
      entity({ sourceUrl: 'https://example.com/atlas' }),
      entity({ id: 'e2', name: 'Other Source', content: 'second source text' }),
      entity({ id: 'e3', name: 'Omitted Source', content: 'third source text' }),
    ]
    const trace = traceFor(entities, 2)
    render(
      <AiAnswerEvidence
        content={`Atlas ships traces [${TOKEN}].`}
        trace={trace}
        onNavigateSource={handleNavigate}
      />,
    )

    const summary = screen.getByText('Retrieval evidence').closest('summary') as HTMLElement
    expect(summary).toHaveTextContent('2 retrieved · 1 cited')
    expect(summary).toHaveTextContent('1 not sent (budget)')

    expect(screen.getByText(`[${TOKEN}]`)).toBeInTheDocument()
    expect(screen.getAllByText('In prompt')).toHaveLength(2)
    expect(screen.getByText('Not sent (budget)')).toBeInTheDocument()
    expect(screen.getByText('Cited by model')).toBeInTheDocument()
    expect(screen.getByText('Not cited')).toBeInTheDocument()
    expect(screen.getByText(/Rank 1 · Score 12.00/)).toBeInTheDocument()
    expect(screen.getByText(/Atlas ships the retrieval trace/)).toBeInTheDocument()

    const uri = screen.getByRole('link', { name: /Canonical source URL/ })
    expect(uri).toHaveAttribute('href', 'https://example.com/atlas')
    expect(uri).toHaveAttribute('rel', 'noreferrer noopener')
    expect(uri).toHaveAttribute('target', '_blank')

    fireEvent.click(screen.getByRole('button', { name: 'Open source: Project Atlas' }))
    expect(handleNavigate).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'e1' }))
  })

  it('states that no local context was sent when augmentation was off', () => {
    const trace = traceFor([entity()], 5, {
      augmentation: 'off',
      candidateCount: 0,
      includedCount: 0,
      omittedCount: 0,
      sources: [],
    })
    render(<AiAnswerEvidence content="Answer" trace={trace} />)

    const summary = screen.getByText('Retrieval evidence').closest('summary') as HTMLElement
    expect(summary).toHaveTextContent('No local context sent')
    expect(summary).not.toHaveTextContent('retrieved')
    expect(
      screen.getByText('This answer was generated without retrieving anything from your library.'),
    ).toBeInTheDocument()
  })

  it('labels a lexical fallback instead of implying semantic evidence', () => {
    const trace = traceFor([entity()], 5, { retrieval: 'hybrid', servedSignal: 'lexical', fallback: 'lexical' })
    render(<AiAnswerEvidence content="Answer" trace={trace} />)
    expect(screen.getByText(/Semantic ranking was unavailable/)).toBeInTheDocument()
    expect(screen.queryByText('Hybrid (BM25 + semantic)')).not.toBeInTheDocument()
  })

  it('lists unresolved citations with the reason they failed', () => {
    const trace = traceFor([entity()])
    render(<AiAnswerEvidence content={'Invented [dks:deadbeef] and malformed dks:xyz.'} trace={trace} />)

    const heading = screen.getByText('Unresolved citations')
    const section = heading.closest('section') as HTMLElement
    expect(within(section).getByText('dks:deadbeef')).toBeInTheDocument()
    expect(within(section).getByText('Not retrieved this turn')).toBeInTheDocument()
    expect(within(section).getByText('Malformed citation')).toBeInTheDocument()
    expect(screen.getByText(/flagged instead of linked/)).toBeInTheDocument()
    expect(screen.getByText('Retrieval evidence').closest('summary')).toHaveTextContent('2 unresolved')
  })

  it('keeps a non-http source URI as text instead of a link', () => {
    const trace = traceFor([entity({ sourceUrl: 'javascript:alert(1)' })])
    render(<AiAnswerEvidence content="Answer" trace={trace} />)
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows web research URLs separately from retrieved prose', () => {
    const trace: RetrievalTrace = {
      ...traceFor([entity()]),
      research: [
        { url: 'https://example.com/a', title: 'Fetched Page', status: 'fetched' },
        { url: 'https://example.com/b', title: '', status: 'failed', error: 'timeout' },
      ],
    }
    render(<AiAnswerEvidence content={'See https://example.com/a for detail.'} trace={trace} />)

    const heading = screen.getByText('Web sources consulted')
    const section = heading.closest('section') as HTMLElement
    expect(within(section).getByRole('link', { name: 'Fetched Page' })).toHaveAttribute(
      'href',
      'https://example.com/a',
    )
    expect(within(section).getByText('https://example.com/b')).toBeInTheDocument()
    expect(within(section).getByText('Fetch failed: timeout')).toBeInTheDocument()
    expect(within(section).getByText('Cited by model')).toBeInTheDocument()
  })
})
