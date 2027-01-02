import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./research', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./research')>()
  return { ...actual, fetchUrls: vi.fn() }
})

vi.mock('@/lib/logging/logger', () => ({
  logger: {
    child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
  },
}))

import { fetchUrls, type ResearchResult } from './research'
import { runResearchTurn } from './research-turn'
import type { ResearchReceipt } from './research-receipt'

const OK: ResearchResult = {
  url: 'https://example.com/a',
  title: 'A',
  content: 'Body of A',
  success: true,
}
const MISSING: ResearchResult = {
  url: 'https://example.com/b',
  title: '',
  content: '',
  success: false,
  error: 'Jina Reader error 500',
}
const REFUSED: ResearchResult = {
  url: 'http://127.0.0.1/secret',
  title: '',
  content: '',
  success: false,
  error: 'Blocked private/reserved IP or local domain: 127.0.0.1',
}

/** Options shared by the tests, with a recording persist callback. */
const baseOptions = (events: string[], persisted: ResearchReceipt[]) => ({
  text: 'Read https://example.com/a please',
  provider: 'openrouter',
  sessionId: 'session-1' as string | null,
  turnId: 'turn-1' as string | null,
  retainExcerpts: true,
  providerDisclosed: true,
  persist: async (receipt: ResearchReceipt) => {
    persisted.push(receipt)
    events.push(`persist:${receipt.sources[0]?.status ?? 'none'}`)
  },
  buildMessages: async (results: ResearchResult[]) => {
    events.push(`build:${results.length}`)
    return { built: results.length }
  },
})

beforeEach(() => {
  vi.mocked(fetchUrls).mockReset()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('runResearchTurn', () => {
  it('persists the draft receipt before the first request leaves the browser', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    vi.mocked(fetchUrls).mockImplementation(async () => {
      events.push('fetch')
      return [OK]
    })

    await runResearchTurn(baseOptions(events, persisted))

    expect(events.slice(0, 3)).toEqual(['persist:discovered', 'fetch', 'persist:fetched'])
    // The draft carries the discovered URL with no outcome yet.
    expect(persisted[0].sources[0]).toMatchObject({ status: 'discovered', excerpt: '' })
  })

  it('records the exact status of a mixed success/failed/refused run', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    vi.mocked(fetchUrls).mockResolvedValue([OK, MISSING, REFUSED])

    const outcome = await runResearchTurn({
      ...baseOptions(events, persisted),
      text: 'see https://example.com/a https://example.com/b',
    })

    expect(outcome.failedCount).toBe(1)
    expect(outcome.receipt?.sources.map((source) => source.status)).toEqual(['fetched', 'failed'])
    expect(outcome.receipt?.sources[1].reason).toBe('Jina Reader error 500')
    expect(outcome.receipt?.sources[0].excerpt).toContain('Body of A')
  })

  it('records a refused source when the SSRF guard rejects the request', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    vi.mocked(fetchUrls).mockResolvedValue([{ ...REFUSED, url: 'https://example.com/refused-anyway' }])

    const outcome = await runResearchTurn({
      ...baseOptions(events, persisted),
      text: 'see https://example.com/refused-anyway',
    })

    expect(outcome.receipt?.sources[0].status).toBe('refused')
    expect(outcome.failedCount).toBe(1)
  })

  it('builds the prompt from the fetched results and marks only those as context-included', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    vi.mocked(fetchUrls).mockResolvedValue([OK, MISSING])

    const outcome = await runResearchTurn({
      ...baseOptions(events, persisted),
      text: 'see https://example.com/a https://example.com/b',
    })

    expect(events).toContain('build:2')
    expect(outcome.messages).toEqual({ built: 2 })
    const final = persisted[persisted.length - 1]
    expect(final.sources.map((source) => source.contextIncluded)).toEqual([true, false])
    expect(final.sources[0].providerDisclosed).toBe(true)
    // A failed fetch is never recorded as cited evidence.
    expect(final.sources[1].providerDisclosed).toBe(false)
  })

  it('keeps provider disclosure false for an on-device provider', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    vi.mocked(fetchUrls).mockResolvedValue([OK])

    await runResearchTurn({ ...baseOptions(events, persisted), providerDisclosed: false })

    const final = persisted[persisted.length - 1]
    expect(final.sources[0].contextIncluded).toBe(true)
    expect(final.sources[0].providerDisclosed).toBe(false)
  })

  it('creates no receipt and makes no request when the prompt has no URL', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []

    const outcome = await runResearchTurn({
      ...baseOptions(events, persisted),
      text: 'no links in this prompt',
    })

    expect(fetchUrls).not.toHaveBeenCalled()
    expect(outcome.receipt).toBeNull()
    expect(persisted).toEqual([])
    expect(outcome.messages).toEqual({ built: 0 })
  })

  it('announces the URL count before fetching', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    const onFetchStart = vi.fn()
    vi.mocked(fetchUrls).mockResolvedValue([OK])

    await runResearchTurn({ ...baseOptions(events, persisted), onFetchStart })

    expect(onFetchStart).toHaveBeenCalledWith(1)
  })

  it('persists fetched statuses but nothing as included when the turn is aborted while building', async () => {
    const events: string[] = []
    const persisted: ResearchReceipt[] = []
    vi.mocked(fetchUrls).mockResolvedValue([OK])

    const abort = new DOMException('Aborted', 'AbortError')
    await expect(
      runResearchTurn({
        ...baseOptions(events, persisted),
        buildMessages: async () => {
          throw abort
        },
      }),
    ).rejects.toBe(abort)

    const final = persisted[persisted.length - 1]
    expect(final.sources[0].status).toBe('fetched')
    expect(final.sources[0].contextIncluded).toBe(false)
  })

  it('still completes the turn when the receipt cannot be persisted', async () => {
    const events: string[] = []
    vi.mocked(fetchUrls).mockResolvedValue([OK])

    const outcome = await runResearchTurn({
      ...baseOptions(events, []),
      persist: async () => {
        throw new Error('storage unavailable')
      },
    })

    expect(outcome.messages).toEqual({ built: 1 })
    expect(outcome.receipt?.sources[0].contextIncluded).toBe(true)
  })
})
