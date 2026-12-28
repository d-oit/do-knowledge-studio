import { describe, it, expect } from 'vitest'
import { messagesToTurns, turnsToMessages } from './ai-session-converters'
import type { ChatMessage } from '@/lib/ai/types'

describe('ai-session-converters', () => {
  it('round-trips provider attribution (replyMeta) through ChatMessage ↔ AiTurn (#1463 PR 3)', () => {
    const replyMeta = {
      provider: 'openrouter' as const,
      requestedTarget: 'openrouter/auto',
      targetKind: 'router' as const,
      servingModel: 'anthropic/claude-sonnet-4',
      requestId: 'req_conv',
      usage: { promptTokens: 3, completionTokens: 4, totalTokens: 7 },
      finishReason: 'stop',
    }
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'q' },
      { id: 'a1', role: 'assistant', content: 'a', replyMeta },
      { id: 's1', role: 'system', content: 'not persisted' },
    ]

    const turns = messagesToTurns(messages)
    // System messages are not persisted as turns.
    expect(turns).toHaveLength(2)
    // Attribution survives the mapping to persisted turns.
    expect(turns[1]!.replyMeta).toEqual(replyMeta)

    // ...and back to runtime messages on reload.
    const restored = turnsToMessages(turns)
    expect(restored).toHaveLength(2)
    expect(restored[1]!.replyMeta).toEqual(replyMeta)
    expect(restored[1]!.content).toBe('a')
  })

  it('leaves replyMeta absent when a turn carried none', () => {
    const turns = messagesToTurns([{ id: 'a1', role: 'assistant', content: 'a' }])
    expect(turns[0]!.replyMeta).toBeUndefined()
    expect(turnsToMessages(turns)[0]!.replyMeta).toBeUndefined()
  })
})
