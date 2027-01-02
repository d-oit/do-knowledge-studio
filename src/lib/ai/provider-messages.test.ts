import { describe, it, expect } from 'vitest'
import { toProviderMessages } from './provider-messages'
import { citationTokenFor } from './retrieval-trace'
import type { ChatMessage } from './types'

describe('toProviderMessages', () => {
  it('strips replyMeta from outbound messages', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
        },
      },
      { id: 'u-1', role: 'user', content: 'Hi' },
    ]

    const result = toProviderMessages(messages)

    expect(result).toHaveLength(2)
    expect(result[0]).toEqual({ role: 'assistant', content: 'Hello' })
    expect(result[1]).toEqual({ role: 'user', content: 'Hi' })
    // No replyMeta, no id — only role and content cross the wire.
    expect(result[0]).not.toHaveProperty('replyMeta')
    expect(result[0]).not.toHaveProperty('id')
  })

  it('strips servingModel even when explicitly set', () => {
    const messages: ChatMessage[] = [
      {
        role: 'assistant',
        content: 'Answer',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
          servingModel: 'openai/gpt-4o-mini',
        },
      },
    ]

    const result = toProviderMessages(messages)

    expect(JSON.stringify(result)).not.toContain('servingModel')
    expect(JSON.stringify(result)).not.toContain('openai/gpt-4o-mini')
    expect(JSON.stringify(result)).not.toContain('replyMeta')
  })

  it('strips the retrieval trace so no corpus excerpt reaches a provider twice (#1447)', () => {
    // The trace is a host-side audit record: it carries excerpts the prompt
    // already sent, plus record ids and scores. It must never be reserialized
    // into the request body as a second copy of library text.
    const messages: ChatMessage[] = [
      {
        id: 'a-2',
        role: 'assistant',
        content: 'Atlas ships traces.',
        retrievalTrace: {
          augmentation: 'on',
          retrieval: 'lexical',
          servedSignal: 'lexical',
          fallback: 'none',
          query: 'atlas',
          candidateCount: 1,
          includedCount: 1,
          omittedCount: 0,
          sources: [
            {
              token: citationTokenFor('entity', 'e1'),
              kind: 'entity',
              id: 'e1',
              entityId: 'e1',
              displayName: 'Atlas',
              tags: ['atlas'],
              rank: 1,
              score: 4,
              relativeScore: 1,
              excerpt: 'Atlas ships the retrieval trace.',
              excerptStart: 0,
              excerptEnd: 33,
              truncated: false,
              excerptHash: 'deadbeef',
              includedInPrompt: true,
            },
          ],
          research: [],
        },
      },
    ]

    const result = toProviderMessages(messages)
    const serialized = JSON.stringify(result)

    expect(result).toEqual([{ role: 'assistant', content: 'Atlas ships traces.' }])
    expect(serialized).not.toContain('retrievalTrace')
    expect(serialized).not.toContain('dks:')
    expect(serialized).not.toContain('Atlas ships the retrieval trace')
  })

  it('handles legacy messages without metadata', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
    ]

    const result = toProviderMessages(messages)

    expect(result).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
    ])
  })
})
