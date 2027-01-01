/**
 * Pure helpers for the AI Harness chat send pipeline (#1463, #1459).
 *
 * Extracted from `use-ai-harness-chat.ts` so the hook stays inside the
 * repository's 500-LOC budget and each rule below is unit-testable without a
 * React render: provider-error copy, request timeouts, reply attribution, and
 * message merging.
 */

import { AppError, ErrorCode } from '@/lib/errors'
import { translate } from '@/lib/i18n/messages/ai'
import type { ChatAttribution, ChatMessage, ChatReplyMeta, OpenRouterTargetKind } from '@/lib/ai'
import { OPENROUTER_DEFAULT_TARGETS } from '@/lib/ai'
import type { AIProvider } from '@/lib/studio/ai-settings'

/** Abort reason for a turn the provider left hanging (mirrors `AbortSignal.timeout`). */
export const TIMEOUT_ABORT_REASON = 'Request timed out'

/**
 * Arms `controller` to abort after `ms`, using the same reason
 * `AbortSignal.timeout` uses.
 *
 * Deliberately built on `setTimeout` + `AbortController` rather than
 * `AbortSignal.any([controller.signal, AbortSignal.timeout(ms)])`: on an engine
 * that lacks `AbortSignal.any` that composition drops the timeout entirely, so
 * a provider that accepts the request and then goes silent would hang the turn
 * forever with only Stop as an escape (GitNexus on PR #923). This version has
 * no newer-than-ES2020 API to detect.
 *
 * Returns the timeout reader the catch block reports from, plus the clear
 * function `finally` must call so a settled turn never aborts a later one.
 */
export const armRequestTimeout = (controller: AbortController, ms: number) => {
  let didTimeOut = false
  const timeoutId = setTimeout(() => {
    didTimeOut = true
    controller.abort(new DOMException(TIMEOUT_ABORT_REASON, 'TimeoutError'))
  }, ms)
  return {
    didTimeOut: () => didTimeOut,
    clear: () => { clearTimeout(timeoutId) },
  }
}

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
 * Maps a send failure to localized copy, preferring the typed provider error
 * code over message text. The adapter boundary classifies HTTP/network/abort
 * failures into the `AppError` taxonomy, so the UI no longer has to guess from
 * raw provider output; the message-text branch remains for errors thrown
 * outside that boundary (e.g. research or request-building failures).
 */
export const friendlyErrorMessage = (error: unknown): string => {
  if (error instanceof AppError) {
    if (error.code === ErrorCode.AI_PROVIDER_RATE_LIMITED) return translate('ai.chat.error.rateLimited')
    if (error.code === ErrorCode.AI_PROVIDER_TIMEOUT) return translate('ai.chat.error.timeout')
    if (error.code === ErrorCode.AI_PROVIDER_UNREACHABLE) return translate('ai.chat.error.network')
    // The taxonomy has no distinct auth code, so refine the generic provider
    // error by the adapter's structured status prefix (never the raw body).
    if (/error 401|error 403/i.test(error.message)) return translate('ai.chat.error.unauthorized')
    // Only a message marked as localized UI copy may be shown: raw provider
    // text (HTTP bodies, upstream errors) never reaches the transcript.
    if (error.messageIsUserFacing && error.message) return error.message
    return translate('ai.chat.error.unexpected')
  }
  const raw = error instanceof Error ? error.message : ''
  if (/error 401|Unauthorized/i.test(raw)) return translate('ai.chat.error.unauthorized')
  if (/error 429/i.test(raw)) return translate('ai.chat.error.rateLimited')
  if (/Failed to fetch|NetworkError/i.test(raw)) return translate('ai.chat.error.network')
  return translate('ai.chat.error.unexpected')
}
