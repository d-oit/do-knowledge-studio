import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getChromeAIAvailability,
  isChromeAIAvailable,
  chromeAdapter,
} from './chrome-adapter'
import { getAdapter } from './providers'
import { AppError } from '@/lib/errors'

const CHROME_SCOPE = globalThis as {
  LanguageModel?: unknown
}

describe('chrome built-in AI adapter (Issue #1215)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    delete CHROME_SCOPE.LanguageModel
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete CHROME_SCOPE.LanguageModel
  })

  it('is unavailable when the Prompt API is absent (SSR/Node/Firefox)', async () => {
    expect(await isChromeAIAvailable()).toBe(false)
    expect(await getChromeAIAvailability()).toBe('unavailable')
  })

  it('is available only when availability() resolves available', async () => {
    CHROME_SCOPE.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn(),
    }
    expect(await isChromeAIAvailable()).toBe(true)
    expect(await getChromeAIAvailability()).toBe('available')
  })

  it('treats downloadable/downloading as unavailable (no silent multi-GB fetch)', async () => {
    for (const state of ['downloadable', 'downloading', 'unavailable'] as const) {
      CHROME_SCOPE.LanguageModel = {
        availability: vi.fn().mockResolvedValue(state),
        create: vi.fn(),
      }
      expect(await isChromeAIAvailable()).toBe(false)
      expect(await getChromeAIAvailability()).toBe(state)
    }
  })

  it('maps a missing API to a typed unreachable error', async () => {
    await expect(
      chromeAdapter.send({ provider: 'chrome-ai', model: 'gemini-nano', apiKey: '', messages: [] }),
    ).rejects.toMatchObject({ name: 'AppError' })
  })

  it('sends a prompt through the session and reports gemini-nano', async () => {
    const prompt = vi.fn().mockResolvedValue('hello from nano')
    CHROME_SCOPE.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({ prompt }),
    }
    const result = await chromeAdapter.send({
      provider: 'chrome-ai',
      model: 'gemini-nano',
      apiKey: '',
      messages: [{ role: 'user', content: 'hi' }],
    })
    expect(result).toMatchObject({ provider: 'chrome-ai', model: 'gemini-nano' })
    expect(result.content).toContain('nano')
    expect(prompt).toHaveBeenCalledOnce()
  })

  it('streams deltas via promptStreaming when the session supports it', async () => {
    async function* chunks(): AsyncGenerator<string> {
      yield 'hel'
      yield 'lo'
    }
    CHROME_SCOPE.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({ promptStreaming: vi.fn().mockReturnValue(chunks()) }),
    }
    const seen: string[] = []
    const result = await chromeAdapter.sendStream(
      { provider: 'chrome-ai', model: 'gemini-nano', apiKey: '', messages: [] },
      (chunk) => {
        seen.push(chunk)
      },
    )
    expect(result.content).toBe('hello')
    expect(seen.join('')).toBe('hello')
  })

  it('falls back to prompt on the same session when promptStreaming is absent', async () => {
    const prompt = vi.fn().mockResolvedValue('fallback reply')
    const create = vi.fn().mockResolvedValue({ prompt })
    CHROME_SCOPE.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create,
    }
    const seen: string[] = []
    const result = await chromeAdapter.sendStream(
      { provider: 'chrome-ai', model: 'gemini-nano', apiKey: '', messages: [] },
      (chunk) => {
        seen.push(chunk)
      },
    )
    expect(result.content).toBe('fallback reply')
    expect(create).toHaveBeenCalledOnce()
    expect(seen).toEqual([])
  })

  it('maps a rejecting availability check to a typed provider error', async () => {
    CHROME_SCOPE.LanguageModel = {
      availability: vi.fn().mockRejectedValue(new Error('probing failed')),
      create: vi.fn(),
    }
    await expect(
      chromeAdapter.send({ provider: 'chrome-ai', model: 'gemini-nano', apiKey: '', messages: [] }),
    ).rejects.toMatchObject({ name: 'AppError' })
  })

  it('is registered in the provider adapters with no key required', () => {
    const adapter = getAdapter('chrome-ai')
    expect(adapter.requiresKey).toBe(false)
    expect(typeof adapter.sendStream).toBe('function')
  })

  it('keeps abort identity so the harness stays silent on cancel', async () => {
    const abort = new DOMException('aborted', 'AbortError')
    CHROME_SCOPE.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockRejectedValue(abort),
    }
    const error: unknown = await chromeAdapter
      .send({ provider: 'chrome-ai', model: 'gemini-nano', apiKey: '', messages: [] })
      .catch((err: unknown) => err)
    expect(error).toBe(abort)
    expect(error).not.toBeInstanceOf(AppError)
  })
})
