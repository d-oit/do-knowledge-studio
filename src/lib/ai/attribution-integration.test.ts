import { describe, expect, it, vi, afterEach } from 'vitest'
import { getAdapter } from './providers'
import type { ChatRequest } from './types'

/**
 * Integration tests: provider adapters populate ChatResult.attribution (#1463).
 *
 * These verify the full path: HTTP response → Zod schema → attribution
 * builder → ChatResult. The unit tests in attribution.test.ts cover the
 * builders in isolation; these cover the wiring.
 */

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

const openRouterRequest: ChatRequest = {
  provider: 'openrouter',
  model: 'openrouter/auto',
  apiKey: 'test-key',
  messages: [{ role: 'user', content: 'hello' }],
}

const ollamaRequest: ChatRequest = {
  provider: 'ollama',
  model: 'llama3',
  apiKey: '',
  messages: [{ role: 'user', content: 'hello' }],
}

describe('OpenRouter adapter attribution (#1463)', () => {
  it('send() captures id, model, usage, and finish_reason', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({
        id: 'gen-abc123',
        model: 'openai/gpt-4o-mini',
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        choices: [
          {
            message: { content: 'hello there' },
            finish_reason: 'stop',
          },
        ],
      }),
    } as unknown as Response)

    const result = await getAdapter('openrouter').send(openRouterRequest)
    expect(result.content).toBe('hello there')
    expect(result.attribution).toEqual({
      requestId: 'gen-abc123',
      servingModel: 'openai/gpt-4o-mini',
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      finishReason: 'stop',
    })
  })

  it('send() omits attribution when provider reports none', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'hi' } }],
      }),
    } as unknown as Response)

    const result = await getAdapter('openrouter').send(openRouterRequest)
    expect(result.content).toBe('hi')
    expect(result.attribution).toBeUndefined()
  })

  it('send() captures partial usage without fabricating missing fields', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({
        model: 'openai/gpt-4o-mini',
        usage: { prompt_tokens: 42 },
        choices: [{ message: { content: 'hi' } }],
      }),
    } as unknown as Response)

    const result = await getAdapter('openrouter').send(openRouterRequest)
    expect(result.attribution?.servingModel).toBe('openai/gpt-4o-mini')
    expect(result.attribution?.usage).toEqual({ promptTokens: 42 })
    expect(result.attribution?.usage?.totalTokens).toBeUndefined()
  })

  it('send() serves requested router slug as model, not serving model', async () => {
    // When the provider does NOT report a model, attribution.servingModel
    // stays absent — the requested router slug must not leak into it.
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }],
      }),
    } as unknown as Response)

    const result = await getAdapter('openrouter').send(openRouterRequest)
    expect(result.model).toBe('openrouter/auto') // requested target
    expect(result.attribution?.servingModel).toBeUndefined() // not reported
    expect(result.attribution?.finishReason).toBe('stop')
  })

  it('sendStream() merges attribution across SSE chunks', async () => {
    const sseBody = [
      'data: {"id":"gen-stream-1","model":"openai/gpt-4o-mini","choices":[{"delta":{"content":"Hello"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":" world"}}]}',
      '',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n')

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseBody))
        controller.close()
      },
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const chunks: string[] = []
    const result = await getAdapter('openrouter').sendStream(openRouterRequest, (c) => chunks.push(c))

    expect(result.content).toBe('Hello world')
    expect(chunks).toEqual(['Hello', ' world'])
    expect(result.attribution).toEqual({
      requestId: 'gen-stream-1',
      servingModel: 'openai/gpt-4o-mini',
      usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
      finishReason: 'stop',
    })
  })

  it('sendStream() omits attribution when no chunk reports any', async () => {
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"hi"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n')

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseBody))
        controller.close()
      },
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const result = await getAdapter('openrouter').sendStream(openRouterRequest, () => {})
    expect(result.content).toBe('hi')
    expect(result.attribution).toBeUndefined()
  })

  it('sendStream() tolerates explicit null finish_reason in progress chunks (#1463 review)', async () => {
    // OpenRouter emits finish_reason: null for in-progress chunks. With
    // .optional() the frame was rejected and its content dropped; .nullish()
    // parses it and null is treated as absent by the attribution builder.
    const sseBody = [
      'data: {"id":"gen-null-1","model":"openai/gpt-4o-mini","choices":[{"delta":{"content":"Hello"},"finish_reason":null}]}',
      '',
      'data: {"choices":[{"delta":{"content":" world"},"finish_reason":null}]}',
      '',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n')

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseBody))
        controller.close()
      },
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const chunks: string[] = []
    const result = await getAdapter('openrouter').sendStream(openRouterRequest, (c) => chunks.push(c))

    // Content from null-finish_reason chunks must NOT be dropped.
    expect(result.content).toBe('Hello world')
    expect(chunks).toEqual(['Hello', ' world'])
    // null finish_reason is treated as absent; only the final "stop" is kept.
    expect(result.attribution?.finishReason).toBe('stop')
    expect(result.attribution?.requestId).toBe('gen-null-1')
    expect(result.attribution?.servingModel).toBe('openai/gpt-4o-mini')
  })

  it('send() tolerates explicit null usage fields (#1463 review)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({
        id: null,
        model: 'openai/gpt-4o-mini',
        usage: { prompt_tokens: null, completion_tokens: 50, total_tokens: null },
        choices: [{ message: { content: 'hi' }, finish_reason: null }],
      }),
    } as unknown as Response)

    const result = await getAdapter('openrouter').send(openRouterRequest)
    expect(result.content).toBe('hi')
    // null fields are treated as absent, not leaked into attribution.
    expect(result.attribution?.requestId).toBeUndefined()
    expect(result.attribution?.servingModel).toBe('openai/gpt-4o-mini')
    expect(result.attribution?.usage).toEqual({ completionTokens: 50 })
    expect(result.attribution?.finishReason).toBeUndefined()
  })
})

describe('Ollama adapter attribution (#1463)', () => {
  it('send() captures model, done_reason, and eval counts', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({
        model: 'llama3',
        message: { content: 'hello from ollama' },
        done_reason: 'stop',
        prompt_eval_count: 200,
        eval_count: 80,
      }),
    } as unknown as Response)

    const result = await getAdapter('ollama').send(ollamaRequest)
    expect(result.content).toBe('hello from ollama')
    expect(result.attribution).toEqual({
      servingModel: 'llama3',
      finishReason: 'stop',
      usage: { promptTokens: 200, completionTokens: 80, totalTokens: 280 },
    })
  })

  it('send() omits attribution when provider reports none', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 'hi' } }),
    } as unknown as Response)

    const result = await getAdapter('ollama').send(ollamaRequest)
    expect(result.content).toBe('hi')
    expect(result.attribution).toBeUndefined()
  })

  it('sendStream() captures attribution from the final NDJSON chunk', async () => {
    const ndjsonBody = [
      '{"model":"llama3","message":{"content":"Hello"}}',
      '{"model":"llama3","message":{"content":" world"}}',
      '{"model":"llama3","message":{"content":""},"done_reason":"stop","prompt_eval_count":50,"eval_count":100}',
      '',
    ].join('\n')

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(ndjsonBody))
        controller.close()
      },
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const chunks: string[] = []
    const result = await getAdapter('ollama').sendStream(ollamaRequest, (c) => chunks.push(c))

    expect(result.content).toBe('Hello world')
    expect(result.attribution).toEqual({
      servingModel: 'llama3',
      finishReason: 'stop',
      usage: { promptTokens: 50, completionTokens: 100, totalTokens: 150 },
    })
  })

  it('sendStream() does not fabricate totalTokens from a single count', async () => {
    const ndjsonBody = [
      '{"message":{"content":"hi"}}',
      '{"message":{"content":""},"done_reason":"stop","eval_count":42}',
      '',
    ].join('\n')

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(ndjsonBody))
        controller.close()
      },
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const result = await getAdapter('ollama').sendStream(ollamaRequest, () => {})
    expect(result.attribution?.usage?.completionTokens).toBe(42)
    expect(result.attribution?.usage?.totalTokens).toBeUndefined()
    expect(result.attribution?.usage?.promptTokens).toBeUndefined()
  })
})

// Local and Chrome adapters return object literals without an `attribution`
// key — verified by code inspection of local-adapter.ts and chrome-adapter.ts
// (both return `{ content, provider, model }` with no attribution field).
// Their dedicated test files (local-adapter.test.ts, chrome-adapter.test.ts)
// cover send/sendStream behavior with mocked transports. The ChatResult type
// marks attribution as optional, so omitting it is type-safe (#1463).
