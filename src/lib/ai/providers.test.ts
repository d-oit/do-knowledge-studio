import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getAdapter,
  sendChat,
  sendChatStream,
  fetchOllamaModels,
  validateOllamaUrl,
  readStreamLines,
  buildProviderRequest,
} from './providers'
import { OPENROUTER_ROUTERS, type ChatMessage, type ChatRequest } from './types'
import { ErrorCode } from '@/lib/errors'

// ─── getAdapter ─────────────────────────────────────────────────────────────

describe('getAdapter', () => {
  it('returns OpenRouter adapter for "openrouter"', () => {
    const adapter = getAdapter('openrouter')
    expect(adapter.id).toBe('openrouter')
    expect(adapter.requiresKey).toBe(true)
  })

  it('returns Ollama adapter for "ollama"', () => {
    const adapter = getAdapter('ollama')
    expect(adapter.id).toBe('ollama')
    expect(adapter.requiresKey).toBe(false)
  })
  it('returns Local adapter for "local"', () => {
    const adapter = getAdapter('local')
    expect(adapter.id).toBe('local')
    expect(adapter.requiresKey).toBe(false)
  })

  it('local adapter has sendStream method', () => {
    expect(typeof getAdapter('local').sendStream).toBe('function')
  })

  it('local adapter does not require an API key', () => {
    expect(getAdapter('local').requiresKey).toBe(false)
  })

  it('adapters both have sendStream method', () => {
    expect(typeof getAdapter('openrouter').sendStream).toBe('function')
    expect(typeof getAdapter('ollama').sendStream).toBe('function')
  })
})

// ─── OpenRouter requires API key ────────────────────────────────────────────

describe('OpenRouter API key requirement', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('throws when API key is empty string on send()', async () => {
    const adapter = getAdapter('openrouter')
    await expect(
      adapter.send({
        provider: 'openrouter',
        model: 'openrouter/auto',
        apiKey: '',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })

  it('throws when API key is empty string on sendStream()', async () => {
    const adapter = getAdapter('openrouter')
    await expect(
      adapter.sendStream(
        {
          provider: 'openrouter',
          model: 'openrouter/auto',
          apiKey: '',
          messages: [{ role: 'user', content: 'hello' }],
        },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })
})

// ─── Ollama does NOT require API key ────────────────────────────────────────

describe('Ollama no API key requirement', () => {
  it('Ollama adapter has requiresKey = false', () => {
    const adapter = getAdapter('ollama')
    expect(adapter.requiresKey).toBe(false)
  })

  it('Ollama send() works without providing an API key', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 'hi from ollama' } }),
    } as unknown as Response)

    const adapter = getAdapter('ollama')
    const result = await adapter.send({
      provider: 'ollama',
      model: 'llama3',
      apiKey: '', // empty key — should still work
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(result.content).toBe('hi from ollama')
    expect(result.provider).toBe('ollama')

    globalThis.fetch = originalFetch
  })
})

// ─── validateOllamaUrl ──────────────────────────────────────────────────────

describe('validateOllamaUrl: accepts valid URLs', () => {
  it('accepts localhost URL', () => {
    expect(validateOllamaUrl('http://localhost:11434')).toBe(
      'http://localhost:11434',
    )
  })

  it('accepts https localhost', () => {
    expect(validateOllamaUrl('https://localhost:11435')).toBe(
      'https://localhost:11435',
    )
  })

  it('accepts 127.0.0.1 URL', () => {
    expect(validateOllamaUrl('http://127.0.0.1:11434')).toBe(
      'http://127.0.0.1:11434',
    )
  })

  // URL.hostname returns '[::1]' (bracketed) per the WHATWG URL spec, so the
  // allowlist carries the bracketed form. This test previously documented the
  // reverse — that a valid IPv6 loopback Ollama URL was rejected as untrusted.
  it('accepts bracketed IPv6 loopback', () => {
    expect(validateOllamaUrl('http://[::1]:11434')).toBe('http://[::1]:11434')
  })

  it('still rejects a non-loopback IPv6 literal', () => {
    expect(() => validateOllamaUrl('http://[2001:db8::1]:11434')).toThrow(
      'must point to localhost',
    )
  })

  it('accepts .local hostnames', () => {
    expect(validateOllamaUrl('http://myhost.local:11434')).toBe(
      'http://myhost.local:11434',
    )
  })

  it('accepts hostname ending with .local even with subdomain', () => {
    expect(validateOllamaUrl('http://pi.homelab.local:11434')).toBe(
      'http://pi.homelab.local:11434',
    )
  })

  it('strips trailing slashes', () => {
    expect(validateOllamaUrl('http://localhost:11434/')).toBe(
      'http://localhost:11434',
    )
    expect(validateOllamaUrl('http://localhost:11434///')).toBe(
      'http://localhost:11434',
    )
  })
})

describe('validateOllamaUrl: rejects invalid URLs', () => {
  it('rejects ftp protocol', () => {
    expect(() => validateOllamaUrl('ftp://localhost:11434')).toThrow(
      'must use http or https',
    )
  })

  it('rejects ws protocol', () => {
    expect(() => validateOllamaUrl('ws://localhost:11434')).toThrow(
      'must use http or https',
    )
  })

  it('rejects file protocol', () => {
    expect(() => validateOllamaUrl('file:///some/path')).toThrow(
      'must use http or https',
    )
  })

  it('rejects external hostname', () => {
    expect(() => validateOllamaUrl('http://example.com:11434')).toThrow(
      'must point to localhost',
    )
  })

  it('rejects public IP address', () => {
    expect(() => validateOllamaUrl('http://8.8.8.8:11434')).toThrow(
      'must point to localhost',
    )
  })

  it('rejects 0.0.0.0 (not in allowed set)', () => {
    expect(() => validateOllamaUrl('http://0.0.0.0:11434')).toThrow(
      'must point to localhost',
    )
  })

  it('rejects invalid URL string entirely', () => {
    expect(() => validateOllamaUrl('not-a-url')).toThrow(
      'Invalid Ollama base URL',
    )
  })

  it('rejects empty string', () => {
    expect(() => validateOllamaUrl('')).toThrow('Invalid Ollama base URL')
  })
})

// ─── fetchOllamaModels error handling ──────────────────────────────────────

describe('fetchOllamaModels', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('fetches model list from Ollama', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ models: [{ name: 'llama3' }, { name: 'mistral' }] }),
    } as unknown as Response)

    const models = await fetchOllamaModels('http://localhost:11434')
    expect(models).toEqual(['llama3', 'mistral'])
  })

  it('refuses to follow a redirect off the allowlist', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({ models: [] }),
    } as unknown as Response)
    globalThis.fetch = mockFetch

    await fetchOllamaModels('http://localhost:11434')

    // fetch follows redirects by default, so a permitted host could bounce the
    // request to a public origin the hostname check never sees. redirect:
    // 'error' closes that hop.
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
  })

  it('returns empty array when models field is missing', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({}),
    } as unknown as Response)

    const models = await fetchOllamaModels('http://localhost:11434')
    expect(models).toEqual([])
  })

  it('returns empty array when models field is empty array', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ models: [] }),
    } as unknown as Response)

    const models = await fetchOllamaModels('http://localhost:11434')
    expect(models).toEqual([])
  })

  it('throws on non-OK response', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
    } as unknown as Response)

    await expect(fetchOllamaModels('http://localhost:11434')).rejects.toThrow(
      'Ollama tags error 500',
    )
  })

  it('throws on 404 response', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
    } as unknown as Response)

    await expect(fetchOllamaModels('http://localhost:11434')).rejects.toThrow(
      'Ollama tags error 404',
    )
  })

  it('throws on invalid Ollama URL', async () => {
    await expect(fetchOllamaModels('http://evil.com/api')).rejects.toThrow(
      'must point to localhost',
    )
  })

  it('throws on non-http URL', async () => {
    await expect(fetchOllamaModels('ftp://localhost:11434')).rejects.toThrow(
      'must use http or https',
    )
  })

  it('times a wedged daemon out without leaning on AbortSignal.timeout (#923)', async () => {
    // The probe must not call AbortSignal.timeout: the chat turn's own timeout
    // avoids those newer signal APIs because supported engines may lack them,
    // and a bare call would throw before the probe could start (GitNexus on
    // PR #923). Delete both before probing.
    const abortSignalStatics = AbortSignal as unknown as Record<string, unknown>
    const anyBackup = abortSignalStatics.any
    const timeoutBackup = abortSignalStatics.timeout
    delete abortSignalStatics.any
    delete abortSignalStatics.timeout

    vi.useFakeTimers()
    try {
      // A daemon that accepts the connection and never answers; real fetch
      // rejects with the signal's abort reason, so the stub does too.
      vi.mocked(globalThis.fetch).mockImplementation((_input, init) => {
        const { promise, reject } = Promise.withResolvers<Response>()
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
        })
        return promise
      })

      const probe = fetchOllamaModels('http://localhost:11434')
      const rejection = expect(probe).rejects.toThrow('Ollama model list request timed out')
      await vi.advanceTimersByTimeAsync(10_000)
      await rejection
    } finally {
      vi.useRealTimers()
      abortSignalStatics.any = anyBackup
      abortSignalStatics.timeout = timeoutBackup
    }
  })
})

// ─── sendChat (integration) ─────────────────────────────────────────────────

describe('sendChat', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('delegates to the correct OpenRouter adapter', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ choices: [{ message: { content: 'Hello!' } }] }),
    } as unknown as Response)

    const result = await sendChat({
      provider: 'openrouter',
      model: 'openrouter/auto',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(result.content).toBe('Hello!')
    expect(result.provider).toBe('openrouter')
  })
})

// ─── sendChatStream (integration) ───────────────────────────────────────────

describe('sendChatStream', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('delegates to the correct OpenRouter adapter for streaming', async () => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n'),
        )
        controller.enqueue(encoder.encode('data: [DONE]\n'))
        controller.close()
      },
    })

    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const onChunk = vi.fn()
    const result = await sendChatStream(
      {
        provider: 'openrouter',
        model: 'openrouter/auto',
        apiKey: 'test-key',
        messages: [{ role: 'user', content: 'hello' }],
      },
      onChunk,
    )

    expect(result.provider).toBe('openrouter')
    expect(onChunk).toHaveBeenCalledWith('Hello')
  })
})

// ─── buildProviderRequest ───────────────────────────────────────────────────
//
// The request setup (target resolution, body, headers, redirect policy) is
// shared by send and sendStream; these pin the one builder both use
// (plan 264 #25).

describe('buildProviderRequest', () => {
  const base = (overrides: Partial<ChatRequest> = {}): ChatRequest => ({
    provider: 'openrouter',
    model: 'openrouter/auto',
    apiKey: 'test-key',
    messages: [{ role: 'user', content: 'hello' }],
    ...overrides,
  })

  it('builds the OpenRouter request with auth and app headers', () => {
    const built = buildProviderRequest(base(), false)
    expect(built.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(built.init.method).toBe('POST')
    expect(built.init.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-key',
      'X-Title': 'Do Knowledge Studio',
    })
    expect(JSON.parse(String(built.init.body))).toEqual({
      model: 'openrouter/auto',
      messages: [{ role: 'user', content: 'hello' }],
    })
  })

  it('adds `stream: true` only for the streaming variant', () => {
    expect(JSON.parse(String(buildProviderRequest(base(), true).init.body)).stream).toBe(true)
    expect(JSON.parse(String(buildProviderRequest(base(), false).init.body))).not.toHaveProperty('stream')
  })

  it('merges the target default params into the OpenRouter body', () => {
    const target = { kind: 'model' as const, slug: 'openrouter/sonoma', display_name: 'Sonoma', default_params: { temperature: 0.2 } }
    const body = JSON.parse(String(buildProviderRequest(base({ model: target }), false).init.body))
    expect(body).toMatchObject({ model: 'openrouter/sonoma', temperature: 0.2 })
  })

  it('builds the Ollama request against the validated base URL with no redirects', () => {
    const built = buildProviderRequest(
      base({ provider: 'ollama', model: 'llama3', apiKey: '', ollamaBaseUrl: 'http://localhost:11434/' }),
      false,
    )
    expect(built.url).toBe('http://localhost:11434/api/chat')
    expect(built.init.redirect).toBe('error')
    expect(built.init.headers).not.toHaveProperty('Authorization')
    expect(JSON.parse(String(built.init.body))).toMatchObject({ model: 'llama3', stream: false })
  })

  it('disables GPU layers for Ollama when CPU-only is requested, in both variants', () => {
    for (const stream of [false, true]) {
      const body = JSON.parse(String(
        buildProviderRequest(base({ provider: 'ollama', model: 'llama3', apiKey: '', ollamaCpuOnly: true }), stream).init.body,
      ))
      expect(body.options).toEqual({ num_gpu: 0 })
    }
  })

  it('rejects an OpenRouter request without a key and an off-allowlist Ollama URL', () => {
    expect(() => buildProviderRequest(base({ apiKey: '' }), false)).toThrow(/API key is required/)
    expect(() => buildProviderRequest(base({ provider: 'ollama', model: 'llama3', apiKey: '', ollamaBaseUrl: 'http://example.com' }), false))
      .toThrow()
  })
})

// ─── OpenRouterAdapter integration ──────────────────────────────────────────

describe('OpenRouterAdapter integration', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('calls OpenRouter API with Auto Router successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from Auto Router!' } }],
      }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: 'openrouter/auto',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer test-key' }),
        body: expect.stringContaining('"model":"openrouter/auto"'),
      }),
    )

    expect(result).toEqual({
      content: 'Hello from Auto Router!',
      provider: 'openrouter',
      model: 'openrouter/auto',
    })
  })

  it('calls OpenRouter API with Free Router successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from Free Router!' } }],
      }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: 'openrouter/free',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"model":"openrouter/free"'),
      }),
    )

    expect(result.model).toBe('openrouter/free')
  })

  it('calls OpenRouter API with Fusion Router successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from Fusion Router!' } }],
      }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: 'openrouter/fusion',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"model":"openrouter/fusion"'),
      }),
    )

    expect(result.model).toBe('openrouter/fusion')
  })

  it('calls OpenRouter API with concrete model successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from GPT-4o Mini!' } }],
      }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"model":"openai/gpt-4o-mini"'),
      }),
    )

    expect(result.model).toBe('openai/gpt-4o-mini')
  })

  it('correctly handles OpenRouter Target object as model parameter', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from Target object!' } }],
      }),
    } as unknown as Response)

    const target = OPENROUTER_ROUTERS[0] // openrouter/auto

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: target,
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining(`"model":"${target.slug}"`),
      }),
    )

    expect(result.model).toBe(target.slug)
  })

  it('calls OpenRouter API with Pareto Router successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from Pareto Router!' } }],
      }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: 'openrouter/pareto',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"model":"openrouter/pareto"'),
      }),
    )

    expect(result.model).toBe('openrouter/pareto')
  })

  it('calls OpenRouter API with Body Builder Router successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Hello from Body Builder!' } }],
      }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    const result = await adapter.send({
      provider: 'openrouter',
      model: 'openrouter/body-builder',
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"model":"openrouter/body-builder"'),
      }),
    )

    expect(result.model).toBe('openrouter/body-builder')
  })

  it('merges default_params into the request body correctly', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({
        choices: [{ message: { content: 'Params test' } }],
      }),
    } as unknown as Response)

    const customTarget = {
      kind: 'router' as const,
      slug: 'openrouter/custom-router',
      display_name: 'Custom Router',
      default_params: { temperature: 0.2, max_tokens: 100 },
    }

    const adapter = getAdapter('openrouter')
    await adapter.send({
      provider: 'openrouter',
      model: customTarget,
      apiKey: 'test-key',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"temperature":0.2'),
      }),
    )
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/chat/completions',
      expect.objectContaining({
        body: expect.stringContaining('"max_tokens":100'),
      }),
    )
  })

  it('behaves consistently on OpenRouter API failures', async () => {
    // A persistent 500 is retried with backoff until the budget is exhausted,
    // then surfaces as a typed provider error.
    vi.useFakeTimers()
    try {
      vi.mocked(globalThis.fetch).mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers(),
        text: () => Promise.resolve('Internal Server Error fallback failure'),
      } as unknown as Response)

      const adapter = getAdapter('openrouter')
      const send = adapter.send({
        provider: 'openrouter',
        model: 'openrouter/auto',
        apiKey: 'test-key',
        messages: [{ role: 'user', content: 'hello' }],
      })
      const rejection = expect(send).rejects.toMatchObject({
        code: ErrorCode.AI_PROVIDER_ERROR,
      })
      await vi.advanceTimersByTimeAsync(60_000)
      await rejection
    } finally {
      vi.useRealTimers()
    }
  })

  it('throws when response has no content', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ choices: [] }),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    await expect(
      adapter.send({
        provider: 'openrouter',
        model: 'openrouter/auto',
        apiKey: 'test-key',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })
})

// ─── OllamaAdapter integration ──────────────────────────────────────────────

describe('OllamaAdapter integration', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('calls Ollama API successfully', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 'Hello from Ollama!' } }),
    } as unknown as Response)

    const adapter = getAdapter('ollama')
    const result = await adapter.send({
      provider: 'ollama',
      model: 'llama3',
      // Ollama needs no key, but ChatRequest requires the field.
      apiKey: '',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://localhost:11434/api/chat',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"model":"llama3"'),
      }),
    )

    expect(result).toEqual({
      content: 'Hello from Ollama!',
      provider: 'ollama',
      model: 'llama3',
    })
  })

  it('calls Ollama API with custom base URL', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 'custom url response' } }),
    } as unknown as Response)

    const adapter = getAdapter('ollama')
    const result = await adapter.send({
      provider: 'ollama',
      model: 'llama3',
      // Ollama needs no key, but ChatRequest requires the field.
      apiKey: '',
      messages: [{ role: 'user', content: 'hello' }],
      ollamaBaseUrl: 'http://localhost:8080',
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://localhost:8080/api/chat',
      expect.any(Object),
    )
    expect(result.content).toBe('custom url response')
  })

  it('calls Ollama API with CPU-only option', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 'CPU response' } }),
    } as unknown as Response)

    const adapter = getAdapter('ollama')
    await adapter.send({
      provider: 'ollama',
      model: 'llama3',
      // Ollama needs no key, but ChatRequest requires the field.
      apiKey: '',
      messages: [{ role: 'user', content: 'hello' }],
      ollamaCpuOnly: true,
    })

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://localhost:11434/api/chat',
      expect.objectContaining({
        body: expect.stringContaining('"num_gpu":0'),
      }),
    )
  })

  it('throws when Ollama response has no content', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({}),
    } as unknown as Response)

    const adapter = getAdapter('ollama')
    await expect(
      adapter.send({
        provider: 'ollama',
        model: 'llama3',
        // Ollama needs no key, but ChatRequest requires the field.
        apiKey: '',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })

  it('throws on Ollama API failure', async () => {
    vi.useFakeTimers()
    try {
      vi.mocked(globalThis.fetch).mockResolvedValue({
        ok: false,
        status: 503,
        headers: new Headers(),
        text: () => Promise.resolve('Service Unavailable'),
      } as unknown as Response)

      const adapter = getAdapter('ollama')
      const send = adapter.send({
        provider: 'ollama',
        model: 'llama3',
        // Ollama needs no key, but ChatRequest requires the field.
        apiKey: '',
        messages: [{ role: 'user', content: 'hello' }],
      })
      const rejection = expect(send).rejects.toMatchObject({
        code: ErrorCode.AI_PROVIDER_ERROR,
      })
      await vi.advanceTimersByTimeAsync(60_000)
      await rejection
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects invalid Ollama URL (non-http protocol)', async () => {
    const adapter = getAdapter('ollama')
    await expect(
      adapter.send({
        provider: 'ollama',
        model: 'llama3',
        // Ollama needs no key, but ChatRequest requires the field.
        apiKey: '',
        messages: [{ role: 'user', content: 'hello' }],
        ollamaBaseUrl: 'ftp://invalid',
      }),
    ).rejects.toThrow('must use http or https')
  })

  it('rejects non-localhost Ollama URL', async () => {
    const adapter = getAdapter('ollama')
    await expect(
      adapter.send({
        provider: 'ollama',
        model: 'llama3',
        // Ollama needs no key, but ChatRequest requires the field.
        apiKey: '',
        messages: [{ role: 'user', content: 'hello' }],
        ollamaBaseUrl: 'http://example.com:11434',
      }),
    ).rejects.toThrow('must point to localhost')
  })
})

// ─── OllamaAdapter sendStream ────────────────────────────────────────────────

describe('OllamaAdapter sendStream', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('streams Ollama response via NDJSON', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('{"message":{"content":"Hello"}}\n'),
        )
        controller.enqueue(
          new TextEncoder().encode('{"message":{"content":" World"}}\n'),
        )
        controller.close()
      },
    })

    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const onChunk = vi.fn()
    const adapter = getAdapter('ollama')
    const result = await adapter.sendStream(
      {
        provider: 'ollama',
        model: 'llama3',
        // Ollama needs no key, but ChatRequest requires the field.
        apiKey: '',
        messages: [{ role: 'user', content: 'hello' }],
      },
      onChunk,
    )

    expect(result.provider).toBe('ollama')
    expect(onChunk).toHaveBeenCalledTimes(2)
  })

  it('throws when Ollama stream has no content', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.close()
      },
    })

    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const adapter = getAdapter('ollama')
    await expect(
      adapter.sendStream(
        {
          provider: 'ollama',
          model: 'llama3',
          // Ollama needs no key, but ChatRequest requires the field.
          apiKey: '',
          messages: [{ role: 'user', content: 'hello' }],
        },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })
})

// ─── OpenRouterAdapter sendStream ────────────────────────────────────────────

describe('OpenRouterAdapter sendStream', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('streams OpenRouter response via SSE', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Hello"}}]}\n',
          ),
        )
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":" World"}}]}\n',
          ),
        )
        controller.enqueue(new TextEncoder().encode('data: [DONE]\n'))
        controller.close()
      },
    })

    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const onChunk = vi.fn()
    const adapter = getAdapter('openrouter')
    const result = await adapter.sendStream(
      {
        provider: 'openrouter',
        model: 'openrouter/auto',
        apiKey: 'test-key',
        messages: [{ role: 'user', content: 'hello' }],
      },
      onChunk,
    )

    expect(result.provider).toBe('openrouter')
    expect(onChunk).toHaveBeenCalledTimes(2)
  })

  it('throws when OpenRouter stream has no content', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.close()
      },
    })

    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      body: stream,
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    await expect(
      adapter.sendStream(
        {
          provider: 'openrouter',
          model: 'openrouter/auto',
          apiKey: 'test-key',
          messages: [{ role: 'user', content: 'hello' }],
        },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })

  it('throws on stream API failure', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: () => Promise.resolve('Unauthorized'),
    } as unknown as Response)

    const adapter = getAdapter('openrouter')
    await expect(
      adapter.sendStream(
        {
          provider: 'openrouter',
          model: 'openrouter/auto',
          apiKey: 'invalid-key',
          messages: [{ role: 'user', content: 'hello' }],
        },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
  })
})

// ─── provider payload shape: UI-only fields must not ship (#928) ─────────────

describe('provider payloads carry only protocol fields', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  /** History exactly as the chat hook builds it: app-internal `id` included. */
  const historyWithIds: ChatMessage[] = [
    { id: 'init-assistant', role: 'assistant', content: 'ready' },
    { id: 'u-1', role: 'user', content: 'hello' },
  ]

  const expectedMessages = [
    { role: 'assistant', content: 'ready' },
    { role: 'user', content: 'hello' },
  ]

  /** Parses the JSON request body of the nth fetch call (the real object). */
  const requestBody = (callIndex: number): { messages: Record<string, unknown>[] } => {
    const init = vi.mocked(globalThis.fetch).mock.calls[callIndex][1] as RequestInit
    return JSON.parse(String(init.body)) as { messages: Record<string, unknown>[] }
  }

  /** A Response whose body streams the given raw SSE/NDJSON frames. */
  const streamingResponse = (frames: string[]): Response => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame))
        controller.close()
      },
    })
    return { ok: true, body: stream } as unknown as Response
  }

  it('OpenRouter send() drops the UI id', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ choices: [{ message: { content: 'hi' } }] }),
    } as unknown as Response)

    await getAdapter('openrouter').send({
      provider: 'openrouter',
      model: 'openrouter/auto',
      apiKey: 'test-key',
      messages: historyWithIds,
    })

    const body = requestBody(0)
    expect(body.messages).toEqual(expectedMessages)
    expect(body.messages[0]).not.toHaveProperty('id')
    expect(body.messages[1]).not.toHaveProperty('id')
  })

  it('OpenRouter sendStream() drops the UI id', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      streamingResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n']),
    )

    await getAdapter('openrouter').sendStream(
      {
        provider: 'openrouter',
        model: 'openrouter/auto',
        apiKey: 'test-key',
        messages: historyWithIds,
      },
      vi.fn(),
    )

    const body = requestBody(0)
    expect(body.messages).toEqual(expectedMessages)
    expect(body.messages[0]).not.toHaveProperty('id')
    expect(body.messages[1]).not.toHaveProperty('id')
  })

  it('Ollama send() drops the UI id', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 'hi' } }),
    } as unknown as Response)

    await getAdapter('ollama').send({
      provider: 'ollama',
      model: 'llama3',
      apiKey: '',
      messages: historyWithIds,
    })

    const body = requestBody(0)
    expect(body.messages).toEqual(expectedMessages)
    expect(body.messages[0]).not.toHaveProperty('id')
    expect(body.messages[1]).not.toHaveProperty('id')
  })

  it('Ollama sendStream() drops the UI id', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      streamingResponse(['{"message":{"content":"hi"}}\n']),
    )

    await getAdapter('ollama').sendStream(
      {
        provider: 'ollama',
        model: 'llama3',
        apiKey: '',
        messages: historyWithIds,
      },
      vi.fn(),
    )

    const body = requestBody(0)
    expect(body.messages).toEqual(expectedMessages)
    expect(body.messages[0]).not.toHaveProperty('id')
    expect(body.messages[1]).not.toHaveProperty('id')
  })
})

// ─── streaming frame reader: final frame, split UTF-8, CRLF, malformed (#1128) ─

describe('streaming frame reader flushes the final unterminated frame', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  const sseResponse = (chunks: Uint8Array[]): Response => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(c)
        controller.close()
      },
    })
    return { ok: true, body: stream } as unknown as Response
  }

  it('emits the final SSE frame without a trailing newline', async () => {
    const enc = new TextEncoder()
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      sseResponse([enc.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}')]),
    )
    const onChunk = vi.fn()
    const result = await getAdapter('openrouter').sendStream(
      { provider: 'openrouter', model: 'openrouter/auto', apiKey: 'k', messages: [{ role: 'user', content: 'hi' }] },
      onChunk,
    )
    expect(result.content).toBe('Hello')
    expect(onChunk).toHaveBeenCalledWith('Hello')
  })

  it('emits the final NDJSON frame without a trailing newline', async () => {
    const enc = new TextEncoder()
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      sseResponse([enc.encode('{"message":{"content":"World"}}')]),
    )
    const onChunk = vi.fn()
    const result = await getAdapter('ollama').sendStream(
      { provider: 'ollama', model: 'llama3', apiKey: '', messages: [{ role: 'user', content: 'hi' }] },
      onChunk,
    )
    expect(result.content).toBe('World')
  })

  it('handles CRLF framing and skips malformed frames', async () => {
    const enc = new TextEncoder()
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      sseResponse([enc.encode('data: {"choices":[{"delta":{"content":"A"}}]}\r\ndata: not-json\r\ndata: {"choices":[{"delta":{"content":"B"}}]}\r\n')]),
    )
    const onChunk = vi.fn()
    const result = await getAdapter('openrouter').sendStream(
      { provider: 'openrouter', model: 'openrouter/auto', apiKey: 'k', messages: [{ role: 'user', content: 'hi' }] },
      onChunk,
    )
    expect(result.content).toBe('AB')
  })

  it('decodes a multi-byte character split across chunks', async () => {
    const enc = new TextEncoder()
    const frame = 'data: {"choices":[{"delta":{"content":"caf\\u00e9"}}]}\n'
    const bytes = enc.encode(frame)
    const mid = bytes.length - 4
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      sseResponse([bytes.slice(0, mid), bytes.slice(mid)]),
    )
    const onChunk = vi.fn()
    const result = await getAdapter('openrouter').sendStream(
      { provider: 'openrouter', model: 'openrouter/auto', apiKey: 'k', messages: [{ role: 'user', content: 'hi' }] },
      onChunk,
    )
    expect(result.content).toContain('caf')
  })

  it('readStreamLines flushes a trailing partial line', async () => {
    const enc = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('hello'))
        controller.close()
      },
    })
    const reader = stream.getReader()
    const seen: string[] = []
    await readStreamLines(reader, (line) => { seen.push(line) })
    expect(seen).toEqual(['hello'])
  })
})

describe('non-streaming responses reject malformed 2xx bodies as AppError', () => {
  it('a 200 with an HTML body surfaces as AI_PROVIDER_ERROR, not a raw SyntaxError (plan 264 finding 9)', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.reject(new SyntaxError('Unexpected token < in JSON')),
    } as unknown as Response)
    try {
      const adapter = getAdapter('ollama')
      await expect(
        adapter.send({
          provider: 'ollama',
          model: 'llama3',
          apiKey: '',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('a 200 whose body fails the schema surfaces as AI_PROVIDER_ERROR, not a raw ZodError', async () => {
    const originalFetch = globalThis.fetch
    // `content` must be a string: this genuinely violates OllamaResponseSchema
    // and exercises parseProviderResponse's safeParse failure branch (a body
    // of unknown keys would be stripped and parse successfully).
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => ({ message: { content: 42 } }),
    } as unknown as Response)
    try {
      const adapter = getAdapter('ollama')
      await expect(
        adapter.send({
          provider: 'ollama',
          model: 'llama3',
          apiKey: '',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ).rejects.toMatchObject({ code: ErrorCode.AI_PROVIDER_ERROR })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
