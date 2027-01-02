/**
 * Message-shaping helpers for the AI Harness transcript (#1447).
 *
 * Extracted from `use-ai-harness-chat.ts` (Plan 297 names this seam) so the
 * transport/streaming hook keeps its budget while the pure transcript
 * operations stay unit-testable on their own.
 */

import {
  OPENROUTER_DEFAULT_TARGETS,
  type ChatAttribution,
  type ChatMessage,
  type ChatReplyMeta,
  type OpenRouterTargetKind,
  type RetrievalTrace,
} from '@/lib/ai'
import type { AIProvider } from '@/lib/studio/ai-settings'

/**
 * Resolves the OpenRouter target kind for a requested slug. Returns undefined
 * for non-OpenRouter providers or when the slug is not a known target.
 */
const resolveTargetKind = (
  provider: AIProvider,
  model: string,
): OpenRouterTargetKind | undefined => {
  if (provider !== 'openrouter') return undefined
  const target = OPENROUTER_DEFAULT_TARGETS.find((t) => t.slug === model)
  return target?.kind
}

/**
 * Snapshots the reply attribution at dispatch time. Captures only what the
 * user requested — never API keys, endpoint URLs, or raw provider responses.
 * `servingModel` stays unset unless the provider explicitly reports it.
 */
export const snapshotReplyMeta = (provider: AIProvider, model: string): ChatReplyMeta => ({
  provider,
  requestedTarget: model,
  targetKind: resolveTargetKind(provider, model),
})

/**
 * Replaces the trailing assistant bubble with new content. The bubble is
 * created by the sender once the turn has content to show, so the trailing
 * message is the turn's assistant bubble whenever this is called. Both reply
 * paths (streamed deltas and a whole reply returned on the result) update that
 * same bubble. Reply metadata snapped at dispatch is preserved across deltas.
 */
export const withTrailingAssistantMessage = (
  messages: ChatMessage[],
  content: string,
): ChatMessage[] => {
  const updated = [...messages]
  const last = updated[updated.length - 1]
  updated[updated.length - 1] = { ...last, role: 'assistant', content }
  return updated
}

/**
 * Merges provider-reported attribution into the trailing assistant message's
 * replyMeta (#1463). Called once the stream settles, when `ChatResult`
 * carries the provider-reported serving model, request ID, usage, and finish
 * reason. Only defined fields are merged — absent fields stay absent, never
 * fabricated. Returns the original array when there is nothing to merge or
 * no assistant bubble exists yet.
 */
export const withMergedAttribution = (
  messages: ChatMessage[],
  attribution: ChatAttribution | undefined,
): ChatMessage[] => {
  if (attribution === undefined) return messages
  const last = messages[messages.length - 1]
  if (last === undefined || last.role !== 'assistant' || last.replyMeta === undefined) {
    return messages
  }
  const merged: ChatReplyMeta = { ...last.replyMeta }
  if (attribution.servingModel !== undefined) merged.servingModel = attribution.servingModel
  if (attribution.requestId !== undefined) merged.requestId = attribution.requestId
  if (attribution.finishReason !== undefined) merged.finishReason = attribution.finishReason
  if (attribution.usage !== undefined) merged.usage = attribution.usage
  const updated = [...messages]
  updated[updated.length - 1] = { ...last, replyMeta: merged }
  return updated
}

/**
 * Attaches the turn's retrieval-selection record to its assistant bubble
 * (#1447). Returns the original array when there is no bubble yet, so a late
 * settlement cannot invent a message.
 */
export const withRetrievalTrace = (
  messages: ChatMessage[],
  trace: RetrievalTrace | undefined,
): ChatMessage[] => {
  if (trace === undefined) return messages
  const last = messages[messages.length - 1]
  if (last === undefined || last.role !== 'assistant') return messages
  const updated = [...messages]
  updated[updated.length - 1] = { ...last, retrievalTrace: trace }
  return updated
}
