import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  RESEARCH_RECEIPT_MAX_EXCERPT_CHARS,
  RESEARCH_RECEIPT_MAX_QUERY_CHARS,
  RESEARCH_RECEIPT_MAX_SOURCES,
  RESEARCH_RECEIPT_MAX_TITLE_CHARS,
  RESEARCH_RECEIPT_SCHEMA_VERSION,
  applyFetchOutcome,
  countSourcesByStatus,
  createDraftReceipt,
  isSafeExternalUrl,
  markContextIncluded,
  parseResearchReceipt,
  redactResearchReceipt,
  type ResearchReceipt,
} from './research-receipt'
import type { ResearchResult } from './research'

/** A fetched page used as the success case. */
const PAGE: ResearchResult = {
  url: 'https://example.com/article',
  title: 'Example article',
  content: 'Bounded body text about knowledge management.',
  success: true,
}

/** A URL the SSRF guard refuses before any request leaves the browser. */
const BLOCKED_URL = 'http://127.0.0.1/secret'

/** Builds a result for one source. */
const result = (overrides: Partial<ResearchResult> = {}): ResearchResult => ({
  url: 'https://example.com/article',
  title: 'Example article',
  content: 'Body',
  success: true,
  ...overrides,
})

/** Draft receipt over the given URLs with excerpt retention off. */
const draft = (urls: string[], retainExcerpts = false): ResearchReceipt =>
  createDraftReceipt({
    query: 'what is a knowledge studio?',
    provider: 'openrouter',
    sessionId: 'session-1',
    turnId: 'turn-1',
    urls,
    retainExcerpts,
    now: '2027-01-01T00:00:00.000Z',
    id: 'receipt-1',
  })

/** Fetched receipt for a mixed run: one success, one HTTP failure, one refusal. */
const mixedReceipt = (retainExcerpts = true): ResearchReceipt =>
  applyFetchOutcome(
    draft([PAGE.url, 'https://example.com/missing', BLOCKED_URL], retainExcerpts),
    [
      result({ url: PAGE.url, title: PAGE.title, content: PAGE.content }),
      result({
        url: 'https://example.com/missing',
        title: '',
        content: '',
        success: false,
        error: 'Jina Reader error 404',
      }),
      result({
        url: BLOCKED_URL,
        title: '',
        content: '',
        success: false,
        error: 'Blocked private/reserved IP or local domain: 127.0.0.1',
      }),
    ],
    '2027-01-01T00:00:01.000Z',
  )

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createDraftReceipt', () => {
  it('records every discovered source with no fetch outcome and no excerpt', () => {
    const receipt = draft([PAGE.url])
    expect(receipt.schemaVersion).toBe(RESEARCH_RECEIPT_SCHEMA_VERSION)
    expect(receipt.sessionId).toBe('session-1')
    expect(receipt.turnId).toBe('turn-1')
    expect(receipt.sources).toHaveLength(1)
    expect(receipt.sources[0]).toMatchObject({
      url: PAGE.url,
      status: 'discovered',
      title: '',
      excerpt: '',
      excerptRetained: false,
      contextIncluded: false,
      providerDisclosed: false,
    })
  })

  it('collapses a duplicate URL to one source', () => {
    const receipt = draft([PAGE.url, PAGE.url, 'https://example.com/article#fragment'])
    expect(receipt.sources.map((s) => s.url)).toEqual([PAGE.url])
  })

  it('bounds the source list and the query', () => {
    const urls = Array.from({ length: RESEARCH_RECEIPT_MAX_SOURCES + 5 }, (_, i) => `https://example.com/p${i}`)
    expect(draft(urls).sources).toHaveLength(RESEARCH_RECEIPT_MAX_SOURCES)
    const longQuery = draft([PAGE.url])
    const bounded = createDraftReceipt({
      query: 'q'.repeat(RESEARCH_RECEIPT_MAX_QUERY_CHARS + 50),
      provider: 'openrouter',
      sessionId: null,
      turnId: null,
      urls: [],
      retainExcerpts: false,
    })
    expect(longQuery.query).toHaveLength('what is a knowledge studio?'.length)
    expect(bounded.query).toHaveLength(RESEARCH_RECEIPT_MAX_QUERY_CHARS)
  })
})

describe('applyFetchOutcome', () => {
  it('records the exact status of each attempted source in a mixed run', () => {
    const receipt = mixedReceipt()
    const byUrl = new Map(receipt.sources.map((s) => [s.url, s]))
    expect(byUrl.get(PAGE.url)?.status).toBe('fetched')
    expect(byUrl.get(PAGE.url)?.title).toBe(PAGE.title)
    expect(byUrl.get('https://example.com/missing')?.status).toBe('failed')
    expect(byUrl.get('https://example.com/missing')?.reason).toBe('Jina Reader error 404')
    expect(byUrl.get(BLOCKED_URL)?.status).toBe('refused')
    expect(byUrl.get(BLOCKED_URL)?.reason).toContain('Blocked')
  })

  it('leaves a source discovered when its fetch never ran', () => {
    const receipt = applyFetchOutcome(draft([PAGE.url, 'https://example.com/later']), [result()])
    expect(receipt.sources.map((s) => s.status)).toEqual(['fetched', 'discovered'])
  })

  it('retains only a bounded excerpt, and only with consent', () => {
    const longContent = 'x'.repeat(RESEARCH_RECEIPT_MAX_EXCERPT_CHARS * 3)
    const withConsent = applyFetchOutcome(draft([PAGE.url], true), [result({ content: longContent })])
    expect(withConsent.sources[0].excerptRetained).toBe(true)
    expect(withConsent.sources[0].excerpt).toHaveLength(RESEARCH_RECEIPT_MAX_EXCERPT_CHARS)

    const withoutConsent = applyFetchOutcome(draft([PAGE.url], false), [result({ content: longContent })])
    expect(withoutConsent.sources[0].excerptRetained).toBe(false)
    expect(withoutConsent.sources[0].excerpt).toBe('')
  })

  it('bounds a failure reason and never keeps a whole page body', () => {
    const receipt = applyFetchOutcome(draft([PAGE.url, 'https://example.com/missing'], true), [
      result({ content: 'y'.repeat(50_000) }),
      result({ url: 'https://example.com/missing', success: false, content: 'z'.repeat(25_000), error: 'e'.repeat(5_000) }),
    ])
    const failed = receipt.sources[1]
    expect(failed.reason.length).toBeLessThanOrEqual(240)
    expect(failed.excerpt).toBe('')
    expect(receipt.sources[0].excerpt.length).toBeLessThanOrEqual(RESEARCH_RECEIPT_MAX_EXCERPT_CHARS)
  })

  it('bounds a page-controlled title', () => {
    const receipt = applyFetchOutcome(draft([PAGE.url]), [result({ title: 't'.repeat(5_000) })])
    expect(receipt.sources[0].title).toHaveLength(RESEARCH_RECEIPT_MAX_TITLE_CHARS)
  })
})

describe('markContextIncluded', () => {
  it('marks only sources whose snippet actually entered the prompt', () => {
    const receipt = markContextIncluded(mixedReceipt(), [result({ url: PAGE.url, content: PAGE.content })], {
      providerDisclosed: true,
      now: '2027-01-01T00:00:02.000Z',
    })
    const byUrl = new Map(receipt.sources.map((s) => [s.url, s]))
    expect(byUrl.get(PAGE.url)?.contextIncluded).toBe(true)
    expect(byUrl.get(PAGE.url)?.providerDisclosed).toBe(true)
    // A failed or refused source is never "cited evidence".
    expect(byUrl.get('https://example.com/missing')?.contextIncluded).toBe(false)
    expect(byUrl.get(BLOCKED_URL)?.contextIncluded).toBe(false)
  })

  it('keeps provider disclosure false for an on-device provider', () => {
    const receipt = markContextIncluded(mixedReceipt(), [result({ url: PAGE.url })], {
      providerDisclosed: false,
    })
    expect(receipt.sources[0].contextIncluded).toBe(true)
    expect(receipt.sources[0].providerDisclosed).toBe(false)
  })

  it('does not mark a fetched-but-empty body as included', () => {
    const receipt = markContextIncluded(mixedReceipt(), [result({ url: PAGE.url, content: '   ' })], {
      providerDisclosed: true,
    })
    expect(receipt.sources[0].contextIncluded).toBe(false)
  })

  it('ignores a result for a URL the receipt never recorded', () => {
    const receipt = markContextIncluded(draft([PAGE.url]), [result({ url: 'https://other.test/x' })], {
      providerDisclosed: true,
    })
    expect(receipt.sources[0].contextIncluded).toBe(false)
  })
})

describe('countSourcesByStatus', () => {
  it('counts every status including the ones that never fetched', () => {
    expect(countSourcesByStatus(mixedReceipt())).toEqual({
      discovered: 0,
      fetched: 1,
      failed: 1,
      refused: 1,
      contextIncluded: 0,
      providerDisclosed: 0,
    })
  })
})

describe('redactResearchReceipt', () => {
  it('drops excerpts, titles, reasons and the source path', () => {
    const redacted = redactResearchReceipt(mixedReceipt())
    const fetched = redacted.sources[0]
    expect(redacted.redacted).toBe(true)
    expect(fetched.url).toBe('https://example.com/')
    expect(fetched.title).toBe('')
    expect(fetched.excerpt).toBe('')
    expect(fetched.excerptRetained).toBe(false)
    expect(redacted.sources[1].reason).toBe('')
    // The audit trail (statuses) survives redaction.
    expect(redacted.sources.map((s) => s.status)).toEqual(['fetched', 'failed', 'refused'])
  })

  it('is idempotent and keeps an unparseable URL unusable', () => {
    const once = redactResearchReceipt(mixedReceipt())
    expect(redactResearchReceipt(once)).toEqual(once)
    const broken = redactResearchReceipt({
      ...draft([PAGE.url]),
      sources: [{ ...draft([PAGE.url]).sources[0], url: 'not a url' }],
    })
    expect(isSafeExternalUrl(broken.sources[0].url)).toBe(false)
  })
})

describe('receipt validation at the storage boundary', () => {
  it('accepts a receipt that round-trips through JSON', () => {
    const receipt = mixedReceipt()
    const parsed = parseResearchReceipt(JSON.parse(JSON.stringify(receipt)))
    expect(parsed).toEqual({ ok: true, receipt })
  })

  it('rejects an unsupported schema version with a specific reason', () => {
    const parsed = parseResearchReceipt({ ...mixedReceipt(), schemaVersion: 99 })
    expect(parsed).toEqual({ ok: false, reason: 'unsupported-version' })
  })

  it('rejects a non-object record', () => {
    expect(parseResearchReceipt('nope')).toEqual({ ok: false, reason: 'not-an-object' })
    expect(parseResearchReceipt(null)).toEqual({ ok: false, reason: 'not-an-object' })
  })

  it('rejects a record that violates the bounds', () => {
    const receipt = mixedReceipt()
    const tooMany = {
      ...receipt,
      sources: Array.from({ length: RESEARCH_RECEIPT_MAX_SOURCES + 1 }, () => receipt.sources[0]),
    }
    expect(parseResearchReceipt(tooMany)).toEqual({ ok: false, reason: 'invalid-shape' })
    expect(parseResearchReceipt({ ...receipt, query: 42 })).toEqual({ ok: false, reason: 'invalid-shape' })
    expect(
      parseResearchReceipt({ ...receipt, sources: [{ ...receipt.sources[0], status: 'cited' }] }),
    ).toEqual({ ok: false, reason: 'invalid-shape' })
  })
})

describe('isSafeExternalUrl', () => {
  it('allows only http(s) links', () => {
    expect(isSafeExternalUrl('https://example.com/a?b=1')).toBe(true)
    expect(isSafeExternalUrl('http://example.com')).toBe(true)
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeExternalUrl('data:text/html,<script>')).toBe(false)
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false)
    expect(isSafeExternalUrl('not a url')).toBe(false)
  })
})
