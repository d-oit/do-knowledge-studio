import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildProviderRequest, getAdapter } from './providers'
import type { ChatRequest, ProviderId } from './types'

const originalFetch = globalThis.fetch

const requestFor = (provider: ProviderId): ChatRequest => provider === 'openrouter'
  ? {
      provider,
      model: {
        kind: 'model',
        slug: 'openrouter/sonoma',
        display_name: 'Sonoma',
        default_params: { temperature: 0.2 },
      },
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    }
  : {
      provider,
      model: 'llama3',
      apiKey: '',
      ollamaBaseUrl: 'http://localhost:11434',
      ollamaCpuOnly: true,
      messages: [{ role: 'user', content: 'hello' }],
    }

const responseFor = (provider: ProviderId, stream: boolean): Response => {
  if (!stream) {
    return {
      ok: true,
      json: () => Promise.resolve(provider === 'openrouter'
        ? { choices: [{ message: { content: 'ok' } }] }
        : { message: { content: 'ok' } }),
    } as unknown as Response
  }
  const frame = provider === 'openrouter'
    ? 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'
    : '{"message":{"content":"ok"}}\n'
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frame))
      controller.close()
    },
  })
  return { ok: true, body } as unknown as Response
}

describe('provider request fixture parity (plan 264 #25)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it.each([
    ['openrouter', false],
    ['openrouter', true],
    ['ollama', false],
    ['ollama', true],
  ] as const)('%s stream=%s uses the shared request fixture', async (provider, stream) => {
    const request = requestFor(provider)
    const fetchMock = vi.mocked(globalThis.fetch).mockResolvedValue(responseFor(provider, stream))
    const onChunk = vi.fn()
    const adapter = getAdapter(provider)

    const result = stream
      ? await adapter.sendStream(request, onChunk)
      : await adapter.send(request)

    const expected = buildProviderRequest(request, stream)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(expected.url, { ...expected.init, signal: undefined })
    expect(result).toMatchObject({ content: 'ok', provider })
    if (stream) expect(onChunk).toHaveBeenCalledWith('ok')

    const body = JSON.parse(String(expected.init.body)) as Record<string, unknown>
    if (provider === 'openrouter') {
      expect(body).toMatchObject({ model: 'openrouter/sonoma', temperature: 0.2 })
      if (stream) expect(body).toHaveProperty('stream', true)
      else expect(body).not.toHaveProperty('stream')
      expect(expected.init.headers).toMatchObject({ Authorization: 'Bearer test-key' })
    } else {
      expect(body).toMatchObject({ model: 'llama3', stream, options: { num_gpu: 0 } })
      expect(expected.init.redirect).toBe('error')
      expect(expected.init.headers).not.toHaveProperty('Authorization')
    }
  })
})
