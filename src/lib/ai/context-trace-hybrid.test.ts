import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Entity } from '@/lib/studio/types'

/**
 * Served-ranking signal in the retrieval trace (#1447).
 *
 * Mocked rather than exercised through the real embedder: the assertion is
 * about what the trace *claims* when a hybrid request degrades to BM25, which
 * must never read as semantic/AI-verified evidence.
 */

vi.mock('@/lib/search/search-worker-client', () => ({
  searchAsync: vi.fn(),
  searchSemantic: vi.fn(),
}))

import { buildAugmentedMessagesAsync } from './context'
import { searchAsync, searchSemantic } from '@/lib/search/search-worker-client'

const mockedSearchAsync = vi.mocked(searchAsync)
const mockedSearchSemantic = vi.mocked(searchSemantic)

const entity = (id: string, name: string): Entity => ({
  id,
  name,
  type: 'concept',
  description: `${name} notes`,
  content: `${name} notes`,
  tags: [],
  links: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const ENTITIES = [entity('e1', 'Atlas Hit')]
const LEXICAL_RESULT = { id: 'e1', type: 'entity' as const, name: 'Atlas Hit', snippet: 'atlas', score: 1 }
const FUSED_RESULT = { ...LEXICAL_RESULT, signals: ['lexical' as const] }

describe('trace served signal', () => {
  beforeEach(() => {
    mockedSearchAsync.mockReset()
    mockedSearchSemantic.mockReset()
    mockedSearchAsync.mockResolvedValue([LEXICAL_RESULT])
    mockedSearchSemantic.mockResolvedValue({ source: 'hybrid', results: [FUSED_RESULT] })
  })

  it('records a served hybrid ranking without a fallback', async () => {
    const { trace } = await buildAugmentedMessagesAsync([], 'atlas', ENTITIES, [], true, undefined, {
      retrieval: 'hybrid',
    })

    expect(trace).toMatchObject({ retrieval: 'hybrid', servedSignal: 'hybrid', fallback: 'none' })
    expect(trace.sources[0]?.includedInPrompt).toBe(true)
  })

  it('records a lexical fallback with its reason instead of claiming semantic evidence', async () => {
    mockedSearchSemantic.mockResolvedValue({
      source: 'lexical',
      results: [LEXICAL_RESULT],
      reason: 'Embedder unavailable',
    })

    const { trace } = await buildAugmentedMessagesAsync([], 'atlas', ENTITIES, [], true, undefined, {
      retrieval: 'hybrid',
    })

    expect(trace).toMatchObject({
      retrieval: 'hybrid',
      servedSignal: 'lexical',
      fallback: 'lexical',
      fallbackReason: 'Embedder unavailable',
    })
  })

  it('never marks the requested lexical path as a fallback', async () => {
    const { trace } = await buildAugmentedMessagesAsync([], 'atlas', ENTITIES, [], true)

    expect(trace).toMatchObject({ retrieval: 'lexical', servedSignal: 'lexical', fallback: 'none' })
    expect(mockedSearchSemantic).not.toHaveBeenCalled()
  })

  it('does not retrieve at all when augmentation is off', async () => {
    const { trace } = await buildAugmentedMessagesAsync([], 'atlas', ENTITIES, [], false, undefined, {
      retrieval: 'hybrid',
    })

    expect(trace.augmentation).toBe('off')
    expect(mockedSearchAsync).not.toHaveBeenCalled()
    expect(mockedSearchSemantic).not.toHaveBeenCalled()
  })
})
