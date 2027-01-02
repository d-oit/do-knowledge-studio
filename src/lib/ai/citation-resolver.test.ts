import { describe, expect, it } from 'vitest'
import type { Entity } from '@/lib/studio/types'
import { buildRetrievalTrace, type RetrievalTrace, type RetrievedSource } from './retrieval-trace'
import {
  citedResearchUrls,
  resolveAnswerCitations,
  segmentAnswerCitations,
} from './citation-resolver'

const entity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Project Atlas',
  type: 'project',
  description: '',
  content: 'Atlas ships the retrieval trace.',
  tags: [],
  links: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const traceWith = (entities: Entity[], maxResults = 5): RetrievalTrace =>
  buildRetrievalTrace({
    query: 'atlas',
    retrieval: 'lexical',
    servedSignal: 'lexical',
    entities,
    claims: [],
    results: entities.map((item, index) => ({
      id: item.id,
      type: 'entity' as const,
      name: item.name,
      snippet: item.content.slice(0, 30),
      score: 10 - index,
    })),
    maxResults,
    maxSnippetLength: 200,
  })

const sourceAt = (trace: RetrievalTrace, index: number): RetrievedSource =>
  trace.sources[index] as RetrievedSource

describe('resolveAnswerCitations', () => {
  it('resolves a cited token to the retrieved record, not to a display name', () => {
    const trace = traceWith([entity(), entity({ id: 'e2' })])
    const target = sourceAt(trace, 0)
    const report = resolveAnswerCitations(`Project Atlas is described in [${target.token}].`, trace)

    expect(report.counts).toMatchObject({ inPrompt: 2, cited: 1, unresolved: 0 })
    expect(report.citations[0]).toMatchObject({ status: 'resolved', token: target.token })
    expect(report.citations[0]?.source?.entityId).toBe('e1')
    expect(report.uncited.map((item) => item.entityId)).toEqual(['e2'])
  })

  it('resolves the correct one of two same-named entities', () => {
    const trace = traceWith([
      entity({ id: 'e1', name: 'Project Atlas' }),
      entity({ id: 'e2', name: 'Project Atlas', content: 'The other Atlas is an archive.' }),
    ])
    const quoted = sourceAt(trace, 1)
    const report = resolveAnswerCitations(`According to [${quoted.token}], the archive exists.`, trace)

    expect(report.citations[0]?.source?.entityId).toBe('e2')
    expect(report.citations[0]?.source?.displayName).toBe('Project Atlas')
    expect(report.uncited.map((item) => item.entityId)).toEqual(['e1'])
  })

  it('flags a hallucinated token without resolving it', () => {
    const trace = traceWith([entity()])
    const report = resolveAnswerCitations('Atlas is real [dks:deadbeef].', trace)

    expect(report.citations[0]).toMatchObject({ status: 'unknown', reason: 'not-retrieved' })
    expect(report.citations[0]?.source).toBeUndefined()
    expect(report.counts).toMatchObject({ cited: 0, unresolved: 1 })
  })

  it('flags malformed and adversarial tokens', () => {
    const trace = traceWith([entity()])
    const report = resolveAnswerCitations(
      'See dks:, dks:zzzzzzzz, dks:../../etc/passwd and DKS:ABCDEFGH.',
      trace,
    )

    expect(report.citations.map((citation) => citation.reason)).toEqual([
      'malformed',
      'malformed',
      'malformed',
    ])
    expect(report.citations.every((citation) => citation.source === undefined)).toBe(true)
  })

  it('flags a token that resolves to a source the prompt never carried', () => {
    const trace = traceWith([entity(), entity({ id: 'e2', content: 'second' })], 1)
    const excluded = sourceAt(trace, 1)
    const report = resolveAnswerCitations(`Also [${excluded.token}].`, trace)

    expect(report.citations[0]).toMatchObject({ status: 'unsent', reason: 'omitted-from-prompt' })
    expect(report.citations[0]?.source?.entityId).toBe('e2')
  })

  it('flags a source deleted after retrieval as stale', () => {
    const trace = traceWith([entity()])
    const target = sourceAt(trace, 0)
    const report = resolveAnswerCitations(
      `Gone [${target.token}].`,
      trace,
      { availableEntityIds: new Set(['e-other']) },
    )

    expect(report.citations[0]).toMatchObject({ status: 'stale', reason: 'source-deleted' })
  })

  it('refuses a token shared by two records instead of picking one', () => {
    const base = traceWith([entity(), entity({ id: 'e2' })])
    const shared = base.sources[0]?.token ?? ''
    const ambiguous: RetrievalTrace = {
      ...base,
      sources: base.sources.map((source) => ({ ...source, token: shared })),
    }
    const report = resolveAnswerCitations(`Ambiguous [${shared}].`, ambiguous)

    expect(report.citations[0]).toMatchObject({ status: 'ambiguous', reason: 'duplicate-token' })
    expect(report.citations[0]?.source).toBeUndefined()
  })

  it('refuses a single record the builder marked as a collision', () => {
    const base = traceWith([entity()])
    const collided: RetrievalTrace = {
      ...base,
      sources: base.sources.map((source) => ({ ...source, tokenCollision: true })),
    }
    const report = resolveAnswerCitations(
      `Collided [${base.sources[0]?.token ?? ''}].`,
      collided,
    )
    expect(report.citations[0]?.status).toBe('ambiguous')
  })

  it('counts duplicate citations of the same token once', () => {
    const trace = traceWith([entity()])
    const token = sourceAt(trace, 0).token
    const report = resolveAnswerCitations(`First [${token}] then again ${token}.`, trace)

    expect(report.citations).toHaveLength(1)
    expect(report.citations[0]?.occurrences).toBe(2)
    expect(report.occurrences).toHaveLength(2)
  })

  it('returns an empty report without a trace', () => {
    const report = resolveAnswerCitations('Text with [dks:deadbeef].', undefined)
    expect(report.counts).toEqual({ inPrompt: 0, cited: 0, unresolved: 0 })
    expect(report.citations).toEqual([])
  })
})

describe('segmentAnswerCitations', () => {
  it('splits text and citation markers, absorbing the brackets', () => {
    const trace = traceWith([entity()])
    const token = sourceAt(trace, 0).token
    const answer = `Atlas ships traces [${token}] in the drawer.`
    const report = resolveAnswerCitations(answer, trace)
    const segments = segmentAnswerCitations(answer, report)

    expect(segments.map((segment) => segment.kind)).toEqual(['text', 'citation', 'text'])
    expect(segments[0]).toEqual({ kind: 'text', text: 'Atlas ships traces ' })
    const citation = segments[1]
    expect(citation?.kind === 'citation' && citation.occurrence.status).toBe('resolved')
    expect(citation?.kind === 'citation' && answer.slice(citation.occurrence.start, citation.occurrence.end)).toBe(
      `[${token}]`,
    )
    expect(segments[2]).toEqual({ kind: 'text', text: ' in the drawer.' })
  })

  it('keeps an unresolvable token as an addressable segment, never as prose', () => {
    const trace = traceWith([entity()])
    const answer = 'Invented dks:deadbeef here.'
    const segments = segmentAnswerCitations(answer, resolveAnswerCitations(answer, trace))

    expect(segments.map((segment) => segment.kind)).toEqual(['text', 'citation', 'text'])
    expect(segments[1]?.kind === 'citation' && segments[1].occurrence.status).toBe('unknown')
  })

  it('returns one text segment when nothing is cited', () => {
    const trace = traceWith([entity()])
    const answer = 'No citations at all.'
    expect(segmentAnswerCitations(answer, resolveAnswerCitations(answer, trace))).toEqual([
      { kind: 'text', text: answer },
    ])
  })
})

describe('citedResearchUrls', () => {
  it('reports the fetched URL when the answer links it, without touching prose', () => {
    const base = traceWith([entity()])
    const trace: RetrievalTrace = {
      ...base,
      research: [
        { url: 'https://example.com/a', title: 'A', status: 'fetched' },
        { url: 'https://example.com/b', title: 'B', status: 'fetched' },
      ],
    }

    expect(citedResearchUrls('As shown at https://example.com/a, this holds.', trace)).toEqual([
      'https://example.com/a',
    ])
  })

  it('returns nothing without research', () => {
    expect(citedResearchUrls('anything', traceWith([entity()]))).toEqual([])
  })
})
