/**
 * Provider-reported attribution helpers (#1463).
 *
 * Extracted from `providers.ts` to keep it within the module-size budget.
 * Every field is optional and only set when the provider explicitly reports
 * it. Missing or malformed fields are dropped without invalidating content.
 * Nothing here is inferred, estimated, or fabricated.
 *
 * Privacy: these helpers never touch secrets, prompt content, or raw
 * provider bodies — only the structured fields the Zod schemas already
 * validated.
 */
import type { ChatAttribution } from './types'

/** OpenRouter-shaped fields the attribution builders read. */
export interface OpenRouterAttributionFields {
  id?: string
  model?: string
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
  choices?: Array<{ finish_reason?: string }>
}

/** Ollama-shaped fields the attribution builders read. */
export interface OllamaAttributionFields {
  model?: string
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number
}

/**
 * Builds a ChatAttribution from OpenRouter-shaped response fields.
 * Only explicitly reported values are included; nothing is inferred.
 * Returns undefined when no attribution fields are present.
 */
export const buildOpenRouterAttribution = (
  data: OpenRouterAttributionFields,
): ChatAttribution | undefined => {
  const attribution: ChatAttribution = {}
  if (data.id !== undefined) attribution.requestId = data.id
  if (data.model !== undefined) attribution.servingModel = data.model
  if (data.usage !== undefined) {
    const usage: ChatAttribution['usage'] = {}
    if (data.usage.prompt_tokens !== undefined) usage.promptTokens = data.usage.prompt_tokens
    if (data.usage.completion_tokens !== undefined) usage.completionTokens = data.usage.completion_tokens
    if (data.usage.total_tokens !== undefined) usage.totalTokens = data.usage.total_tokens
    if (Object.keys(usage).length > 0) attribution.usage = usage
  }
  const finishReason = data.choices?.[0]?.finish_reason
  if (finishReason !== undefined) attribution.finishReason = finishReason
  return Object.keys(attribution).length > 0 ? attribution : undefined
}

/**
 * Builds a ChatAttribution from Ollama-shaped response fields.
 * Ollama reports `model`, `done_reason`, `prompt_eval_count`, `eval_count`.
 * `totalTokens` is the sum when both counts are present — Ollama does not
 * report a total directly.
 */
export const buildOllamaAttribution = (
  data: OllamaAttributionFields,
): ChatAttribution | undefined => {
  const attribution: ChatAttribution = {}
  if (data.model !== undefined) attribution.servingModel = data.model
  if (data.done_reason !== undefined) attribution.finishReason = data.done_reason
  if (data.prompt_eval_count !== undefined || data.eval_count !== undefined) {
    const usage: ChatAttribution['usage'] = {}
    if (data.prompt_eval_count !== undefined) usage.promptTokens = data.prompt_eval_count
    if (data.eval_count !== undefined) usage.completionTokens = data.eval_count
    if (data.prompt_eval_count !== undefined && data.eval_count !== undefined) {
      usage.totalTokens = data.prompt_eval_count + data.eval_count
    }
    attribution.usage = usage
  }
  return Object.keys(attribution).length > 0 ? attribution : undefined
}

/**
 * Merges a later attribution into an earlier one; later defined fields win.
 * Used by streaming consumers where the final chunk carries usage and
 * finish_reason that earlier chunks omitted.
 */
export const mergeAttribution = (
  base: ChatAttribution | undefined,
  next: ChatAttribution | undefined,
): ChatAttribution | undefined => {
  if (base === undefined) return next
  if (next === undefined) return base
  const merged: ChatAttribution = { ...base }
  if (next.requestId !== undefined) merged.requestId = next.requestId
  if (next.servingModel !== undefined) merged.servingModel = next.servingModel
  if (next.finishReason !== undefined) merged.finishReason = next.finishReason
  if (next.usage !== undefined) {
    merged.usage = { ...merged.usage, ...next.usage }
  }
  return merged
}
