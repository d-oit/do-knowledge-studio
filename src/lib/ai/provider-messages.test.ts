import { describe, it, expect } from 'vitest'
import { toProviderMessages } from './provider-messages'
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
