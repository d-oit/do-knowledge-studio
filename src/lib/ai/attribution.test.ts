import { describe, expect, it } from 'vitest'
import {
  buildOpenRouterAttribution,
  buildOllamaAttribution,
  mergeAttribution,
} from './attribution'

/**
 * Tests for provider-reported attribution helpers (#1463).
 *
 * Safety invariants under test:
 * - Absent fields stay absent (never fabricated)
 * - Malformed/partial usage is dropped, not coerced
 * - servingModel is only set from explicit provider-reported model
 * - Streaming merge: later defined fields win, undefined fields don't erase
 */

describe('buildOpenRouterAttribution', () => {
  it('returns undefined when no attribution fields are present', () => {
    expect(buildOpenRouterAttribution({})).toBeUndefined()
    expect(buildOpenRouterAttribution({ choices: [{}] })).toBeUndefined()
    expect(buildOpenRouterAttribution({ usage: {} })).toBeUndefined()
  })

  it('captures request id, serving model, and finish reason', () => {
    const result = buildOpenRouterAttribution({
      id: 'gen-abc123',
      model: 'openai/gpt-4o-mini',
      choices: [{ finish_reason: 'stop' }],
    })
    expect(result).toEqual({
      requestId: 'gen-abc123',
      servingModel: 'openai/gpt-4o-mini',
      finishReason: 'stop',
    })
  })

  it('captures full usage when all token counts are reported', () => {
    const result = buildOpenRouterAttribution({
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    })
    expect(result?.usage).toEqual({
      promptTokens: 100,
      completionTokens: 50,
      totalTokens: 150,
    })
  })

  it('captures partial usage without fabricating missing fields', () => {
    const result = buildOpenRouterAttribution({
      usage: { prompt_tokens: 100 },
    })
    expect(result?.usage).toEqual({ promptTokens: 100 })
    expect(result?.usage?.completionTokens).toBeUndefined()
    expect(result?.usage?.totalTokens).toBeUndefined()
  })

  it('does not invent totalTokens when only prompt+completion are reported', () => {
    // OpenRouter reports total_tokens directly; we map what is given.
    const result = buildOpenRouterAttribution({
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    })
    expect(result?.usage?.totalTokens).toBeUndefined()
  })

  it('handles empty choices array', () => {
    const result = buildOpenRouterAttribution({ choices: [] })
    expect(result).toBeUndefined()
  })

  it('captures servingModel distinctly from requestId', () => {
    const result = buildOpenRouterAttribution({
      id: 'gen-xyz',
      model: 'anthropic/claude-3.5-sonnet',
    })
    expect(result?.requestId).toBe('gen-xyz')
    expect(result?.servingModel).toBe('anthropic/claude-3.5-sonnet')
  })

  it('treats explicit null fields as absent (#1463 review)', () => {
    const result = buildOpenRouterAttribution({
      id: null,
      model: 'openai/gpt-4o-mini',
      usage: { prompt_tokens: null, completion_tokens: 50, total_tokens: null },
      choices: [{ finish_reason: null }],
    })
    expect(result?.requestId).toBeUndefined()
    expect(result?.servingModel).toBe('openai/gpt-4o-mini')
    expect(result?.usage).toEqual({ completionTokens: 50 })
    expect(result?.finishReason).toBeUndefined()
  })

  it('returns undefined when all fields are explicit null', () => {
    const result = buildOpenRouterAttribution({
      id: null,
      model: null,
      usage: null,
      choices: [{ finish_reason: null }],
    })
    expect(result).toBeUndefined()
  })
})

describe('buildOllamaAttribution', () => {
  it('returns undefined when no attribution fields are present', () => {
    expect(buildOllamaAttribution({})).toBeUndefined()
  })

  it('captures model and done_reason', () => {
    const result = buildOllamaAttribution({
      model: 'llama3',
      done_reason: 'stop',
    })
    expect(result).toEqual({
      servingModel: 'llama3',
      finishReason: 'stop',
    })
  })

  it('computes totalTokens as sum when both counts are present', () => {
    const result = buildOllamaAttribution({
      prompt_eval_count: 200,
      eval_count: 80,
    })
    expect(result?.usage).toEqual({
      promptTokens: 200,
      completionTokens: 80,
      totalTokens: 280,
    })
  })

  it('does not fabricate totalTokens when only one count is present', () => {
    const promptOnly = buildOllamaAttribution({ prompt_eval_count: 200 })
    expect(promptOnly?.usage).toEqual({ promptTokens: 200 })
    expect(promptOnly?.usage?.totalTokens).toBeUndefined()

    const evalOnly = buildOllamaAttribution({ eval_count: 80 })
    expect(evalOnly?.usage).toEqual({ completionTokens: 80 })
    expect(evalOnly?.usage?.totalTokens).toBeUndefined()
  })

  it('captures all fields together', () => {
    const result = buildOllamaAttribution({
      model: 'mistral',
      done_reason: 'length',
      prompt_eval_count: 500,
      eval_count: 1000,
    })
    expect(result).toEqual({
      servingModel: 'mistral',
      finishReason: 'length',
      usage: { promptTokens: 500, completionTokens: 1000, totalTokens: 1500 },
    })
  })

  it('treats explicit null fields as absent (#1463 review)', () => {
    const result = buildOllamaAttribution({
      model: null,
      done_reason: 'stop',
      prompt_eval_count: null,
      eval_count: 42,
    })
    expect(result?.servingModel).toBeUndefined()
    expect(result?.finishReason).toBe('stop')
    expect(result?.usage).toEqual({ completionTokens: 42 })
    expect(result?.usage?.totalTokens).toBeUndefined()
  })
})

describe('mergeAttribution', () => {
  it('returns next when base is undefined', () => {
    const next = { servingModel: 'llama3' }
    expect(mergeAttribution(undefined, next)).toEqual(next)
  })

  it('returns base when next is undefined', () => {
    const base = { servingModel: 'llama3' }
    expect(mergeAttribution(base, undefined)).toEqual(base)
  })

  it('returns undefined when both are undefined', () => {
    expect(mergeAttribution(undefined, undefined)).toBeUndefined()
  })

  it('later defined fields supersede earlier ones', () => {
    const base = {
      requestId: 'gen-old',
      servingModel: 'model-a',
      finishReason: 'length',
    }
    const next = {
      requestId: 'gen-new',
      servingModel: 'model-b',
      finishReason: 'stop',
    }
    expect(mergeAttribution(base, next)).toEqual({
      requestId: 'gen-new',
      servingModel: 'model-b',
      finishReason: 'stop',
    })
  })

  it('undefined fields in next do not erase base values', () => {
    const base = {
      requestId: 'gen-abc',
      servingModel: 'model-a',
      usage: { promptTokens: 100, totalTokens: 150 },
    }
    const next = {
      finishReason: 'stop',
      usage: { completionTokens: 50 },
    }
    const merged = mergeAttribution(base, next)
    expect(merged?.requestId).toBe('gen-abc')
    expect(merged?.servingModel).toBe('model-a')
    expect(merged?.finishReason).toBe('stop')
    expect(merged?.usage).toEqual({
      promptTokens: 100,
      completionTokens: 50,
      totalTokens: 150,
    })
  })

  it('simulates streaming: early chunks have model, final chunk has usage+finish', () => {
    // Early SSE chunk: model only
    let attribution = mergeAttribution(undefined, { servingModel: 'openai/gpt-4o-mini' })
    expect(attribution?.servingModel).toBe('openai/gpt-4o-mini')
    expect(attribution?.usage).toBeUndefined()

    // Middle chunk: content only (no attribution fields)
    attribution = mergeAttribution(attribution, undefined)
    expect(attribution?.servingModel).toBe('openai/gpt-4o-mini')

    // Final chunk: usage + finish_reason
    attribution = mergeAttribution(attribution, {
      usage: { promptTokens: 50, completionTokens: 200, totalTokens: 250 },
      finishReason: 'stop',
    })
    expect(attribution).toEqual({
      servingModel: 'openai/gpt-4o-mini',
      usage: { promptTokens: 50, completionTokens: 200, totalTokens: 250 },
      finishReason: 'stop',
    })
  })
})
