/**
 * Converters between runtime ChatMessage objects and persisted AiTurn records
 * (#1446, Plan 287 PR 2). Extracted from ai-session-switcher.tsx to keep the
 * component under the complexity budget.
 */

import type { ChatMessage } from '@/lib/ai/types'
import { resolveAnswerCitations } from '@/lib/ai/citation-resolver'
import type { AiTurn } from '@/lib/studio/ai-session-types'

/** Returns the message ID, generating one when absent. */
const messageId = (id: string | undefined): string => id ?? crypto.randomUUID()

/** Narrows a ChatMessage role to a persistable AiTurn role. */
const turnRole = (role: ChatMessage['role']): 'user' | 'assistant' =>
  role === 'assistant' ? 'assistant' : 'user'

/**
 * Entity ids the answer cited through a resolvable token (#1447).
 *
 * Only the ids cross into persistence: the retrieval trace itself carries
 * excerpts and stays in memory. Returns undefined when the turn had no trace or
 * cited nothing, so the field stays absent rather than empty.
 */
const citedEntityIds = (m: ChatMessage): string[] | undefined => {
  if (m.role !== 'assistant' || m.retrievalTrace === undefined) return undefined
  const resolved = resolveAnswerCitations(m.content, m.retrievalTrace).citations.flatMap((citation) =>
    citation.status === 'resolved' && citation.source !== undefined ? [citation.source.entityId] : [],
  )
  const unique = [...new Set(resolved)]
  return unique.length === 0 ? undefined : unique
}

/** Converts one ChatMessage to an AiTurn. */
const toTurn = (m: ChatMessage): AiTurn => ({
  id: messageId(m.id),
  role: turnRole(m.role),
  content: m.content,
  timestamp: new Date().toISOString(),
  replyMeta: m.replyMeta,
  citations: citedEntityIds(m),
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
