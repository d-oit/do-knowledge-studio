/**
 * Converters between runtime ChatMessage objects and persisted AiTurn records
 * (#1446, Plan 287 PR 2). Extracted from ai-session-switcher.tsx to keep the
 * component under the complexity budget.
 */

import type { ChatMessage } from '@/lib/ai/types'
import type { AiTurn } from '@/lib/studio/ai-session-types'

/** Returns the message ID, generating one when absent. */
const messageId = (id: string | undefined): string => id ?? crypto.randomUUID()

/** Narrows a ChatMessage role to a persistable AiTurn role. */
const turnRole = (role: ChatMessage['role']): 'user' | 'assistant' =>
  role === 'assistant' ? 'assistant' : 'user'

/** Converts one ChatMessage to an AiTurn. */
const toTurn = (m: ChatMessage): AiTurn => ({
  id: messageId(m.id),
  role: turnRole(m.role),
  content: m.content,
  timestamp: new Date().toISOString(),
  replyMeta: m.replyMeta,
  interrupted: m.interrupted,
})

/** System messages are not persisted as turns. */
const isPersistable = (m: ChatMessage): boolean => m.role !== 'system'

/** Converts persisted AiTurn records to runtime ChatMessage objects. */
export const turnsToMessages = (turns: AiTurn[]): ChatMessage[] =>
  turns.map((turn) => ({
    id: turn.id,
    role: turn.role,
    content: turn.content,
    replyMeta: turn.replyMeta,
    interrupted: turn.interrupted,
  }))

/** Converts runtime ChatMessage objects to persistable AiTurn records. */
export const messagesToTurns = (messages: ChatMessage[]): AiTurn[] =>
  messages.filter(isPersistable).map(toTurn)
