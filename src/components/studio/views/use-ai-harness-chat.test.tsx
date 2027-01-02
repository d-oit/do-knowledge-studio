import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { ChatRequest, ChatResult } from '@/lib/ai'

const { mockSendChatStream, mockBuildAugmentedMessagesAsync, mockCanRequest } = vi.hoisted(() => ({
  mockSendChatStream: vi.fn<(request: ChatRequest, onChunk: (chunk: string) => void) => Promise<ChatResult>>(),
  mockBuildAugmentedMessagesAsync: vi.fn(),
  mockCanRequest: vi.fn(),
}))

vi.mock('@/lib/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai')>()
  return {
    ...actual,
    sendChatStream: mockSendChatStream,
    buildAugmentedMessagesAsync: mockBuildAugmentedMessagesAsync,
    useRateLimiter: () => ({ canRequest: mockCanRequest }),
  }
})

import { useAiHarnessChat, type UseAiHarnessChatOptions } from './use-ai-harness-chat'
import type { RetrievalTrace } from '@/lib/ai/retrieval-trace'
import { AppError, ErrorCode } from '@/lib/errors'
import { translate } from '@/lib/i18n/messages/ai'

/** Baseline hook options; individual tests override what they exercise. */
const baseOptions: UseAiHarnessChatOptions = {
  provider: 'local',
  model: 'onnx-community/Qwen2.5-0.5B-Instruct',
  apiKey: '',
  augment: false,
  allowWebResearch: false,
  ollamaCpuOnly: false,
  ollamaBaseUrl: 'http://localhost:11434',
  localDevice: 'wasm' as const,
  entities: [],
  claims: [],
  requiresKey: false,
}

const resultFor = (content: string): ChatResult => ({
  content,
  provider: 'local',
  model: baseOptions.model,
})

/** Retrieval record for a turn that ran no local retrieval (#1447). */
const disabledTrace: RetrievalTrace = {
  augmentation: 'off',
  retrieval: 'lexical',
  servedSignal: 'lexical',
  fallback: 'none',
  query: '',
  candidateCount: 0,
  includedCount: 0,
  omittedCount: 0,
  sources: [],
  research: [],
}

/** Retrieval record with one prompt-included source (#1447). */
const enabledTrace: RetrievalTrace = {
  ...disabledTrace,
  augmentation: 'on',
  query: 'atlas',
  candidateCount: 1,
  includedCount: 1,
  sources: [
    {
      token: 'dks:1a2b3c4d',
      kind: 'entity',
      id: 'e1',
      entityId: 'e1',
      displayName: 'Project Atlas',
      tags: [],
      rank: 1,
      score: 4,
      relativeScore: 1,
      excerpt: 'Atlas ships the retrieval trace.',
      excerptStart: 0,
      excerptEnd: 33,
      truncated: false,
      excerptHash: 'abc12345',
      includedInPrompt: true,
    },
  ],
}

/** Sends one message through the hook and returns the settled hook result. */
const sendMessage = async (text: string) => {
  const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
  act(() => { hook.result.current.setInput(text) })
  await act(async () => { await hook.result.current.handleSend() })
  return hook
}

describe('useAiHarnessChat', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockBuildAugmentedMessagesAsync.mockResolvedValue({
      messages: [{ role: 'user', content: 'hi' }],
      trace: disabledTrace,
    })
    mockCanRequest.mockReturnValue({ allowed: true, count: 1, limit: 10 })
  })

  it('renders streamed deltas as they arrive', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hello')
      onChunk(' world')
      return resultFor('Hello world')
    })

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toBe('Hello world')
  })

  it('renders the returned reply when the provider streamed nothing', async () => {
    // The in-browser local adapter's non-streamed fallback returns the whole
    // reply on the result and never calls onChunk — the bubble must still fill.
    mockSendChatStream.mockResolvedValue(resultFor('A fallback answer'))

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toBe('A fallback answer')
  })

  it('does not overwrite streamed content with the returned result', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('streamed')
      // Deliberately different from the streamed text: an implementation that
      // unconditionally replaced the chunks with the result would fail here.
      return resultFor('returned result')
    })

    const hook = await sendMessage('hi')

    const assistantMessages = hook.result.current.messages.filter((m) => m.role === 'assistant')
    expect(assistantMessages.at(-1)?.content).toBe('streamed')
  })

  it('maps HTTP 401 / unauthorized errors to friendly copy and logs raw error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = new Error('OpenRouter error 401: {"error":{"message":"Invalid API key","code":401}}')
    mockSendChatStream.mockRejectedValue(err)

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('[Error] Your API key was rejected — check it in settings.')
    expect(last?.content).not.toContain('{"error":')
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('AI harness send failed'),
      expect.objectContaining({
        error: expect.objectContaining({
          message: 'OpenRouter error 401: {"error":{"message":"Invalid API key","code":401}}',
        }),
      }),
    )
    consoleSpy.mockRestore()
  })

  it('maps HTTP 429 rate limit errors to friendly copy', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = new Error('Ollama error 429: Rate limit exceeded')
    mockSendChatStream.mockRejectedValue(err)

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('[Error] The provider is rate-limiting requests — wait and retry.')
    consoleSpy.mockRestore()
  })

  it('maps a typed provider error by code, preferring it over message text', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // The message text looks like a 401, but the typed code says rate-limited:
    // the code must win, proving the UI no longer pattern-matches provider text.
    const err = new AppError(ErrorCode.AI_PROVIDER_RATE_LIMITED, 'OpenRouter error 401: decoy')
    mockSendChatStream.mockRejectedValue(err)

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toContain('[Error] The provider is rate-limiting requests — wait and retry.')
    expect(last?.content).not.toContain('API key was rejected')
    consoleSpy.mockRestore()
  })

  it('maps network errors to friendly copy', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = new TypeError('Failed to fetch')
    mockSendChatStream.mockRejectedValue(err)

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('[Error] Cannot reach the provider — check your connection or provider settings.')
    consoleSpy.mockRestore()
  })

  it('maps the unreachable-provider code to the same network copy', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // The provider layer classifies a transport failure by code; the UI must
    // read that code rather than fall through to the generic copy.
    const err = new AppError(ErrorCode.AI_PROVIDER_UNREACHABLE, 'OpenRouter network error: Failed to fetch')
    mockSendChatStream.mockRejectedValue(err)

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toContain('[Error] Cannot reach the provider — check your connection or provider settings.')
    expect(last?.content).not.toContain('unexpected')
    consoleSpy.mockRestore()
  })

  it('maps unexpected provider errors to friendly copy', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = new Error('provider exploded')
    mockSendChatStream.mockRejectedValue(err)

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('[Error] The provider returned an unexpected error.')
    expect(last?.content).not.toContain('provider exploded')
    consoleSpy.mockRestore()
  })

  it('shows the local adapter’s specific reason instead of the generic copy (plan 264 #10)', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSendChatStream.mockRejectedValue(
      new AppError(ErrorCode.AI_PROVIDER_ERROR, translate('ai.local.error.empty'), { safeMessage: true }),
    )

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toContain('The local model returned an empty response.')
    expect(last?.content).not.toContain('unexpected error')
    consoleSpy.mockRestore()
  })

  it('never echoes raw provider text for a generic provider error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSendChatStream.mockRejectedValue(
      new AppError(ErrorCode.AI_PROVIDER_ERROR, 'OpenRouter error 500: {"error":{"message":"upstream exploded"}}'),
    )

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toContain('The provider returned an unexpected error.')
    expect(last?.content).not.toContain('upstream exploded')
    expect(last?.content).not.toContain('{"error"')
    consoleSpy.mockRestore()
  })

  it('leaves no empty assistant bubble behind when the provider fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSendChatStream.mockRejectedValue(new Error('provider exploded'))

    const hook = await sendMessage('hi')

    const empty = hook.result.current.messages.filter(
      (m) => m.role === 'assistant' && m.content.trim() === '',
    )
    expect(empty).toEqual([])
    consoleSpy.mockRestore()
  })

  it('leaves no assistant bubble when the turn is aborted before any delta', async () => {
    mockSendChatStream.mockRejectedValue(new DOMException('Aborted', 'AbortError'))

    const hook = await sendMessage('hi')

    const messages = hook.result.current.messages
    expect(messages.map((m) => m.role)).toEqual(['assistant', 'user'])
    expect(messages.at(-1)?.content).toBe('hi')
  })

  it('keeps the partial reply when the turn is aborted mid-stream', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Partial answer')
      throw new DOMException('Aborted', 'AbortError')
    })

    const hook = await sendMessage('hi')

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toBe('Partial answer')
  })

  it('counts a successful turn that streamed content', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hello')
      return resultFor('Hello')
    })

    const hook = await sendMessage('hi')

    expect(hook.result.current.completedTurns).toBe(1)
  })

  it('counts a successful turn that only answered on the result', async () => {
    mockSendChatStream.mockResolvedValue(resultFor('A fallback answer'))

    const hook = await sendMessage('hi')

    expect(hook.result.current.completedTurns).toBe(1)
  })

  it('does not count a provider failure as a completed turn', async () => {
    mockSendChatStream.mockRejectedValue(new Error('provider exploded'))

    const hook = await sendMessage('hi')

    // The turn ended, but with an `[Error] …` bubble: nothing completed here.
    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('counts a provider failure as a failed turn for the failure announcement', async () => {
    mockSendChatStream.mockRejectedValue(new Error('provider exploded'))

    const hook = await sendMessage('hi')

    // #926 review: the transcript is `aria-live="off"`, so a failed turn must be
    // reported through its own signal or it is never spoken at all.
    expect(hook.result.current.failedTurns).toBe(1)
    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('counts a timed-out turn as failed', async () => {
    // The timeout branch reports through `failedTurns` too: it appends a bubble
    // and returns before the success signal.
    const abortSignalStatics = AbortSignal as unknown as Record<string, unknown>
    const anyBackup = abortSignalStatics.any
    const timeoutBackup = abortSignalStatics.timeout
    delete abortSignalStatics.any
    delete abortSignalStatics.timeout

    mockSendChatStream.mockImplementation((request) => {
      const { promise, reject } = Promise.withResolvers<ChatResult>()
      request.signal?.addEventListener('abort', () => {
        reject(request.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      })
      return promise
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })

    vi.useFakeTimers()
    try {
      let turn: Promise<void> | undefined
      await act(async () => {
        turn = hook.result.current.handleSend()
        await vi.advanceTimersByTimeAsync(120_000)
      })
      await act(async () => { await turn })
    } finally {
      vi.useRealTimers()
      abortSignalStatics.any = anyBackup
      abortSignalStatics.timeout = timeoutBackup
    }

    expect(hook.result.current.failedTurns).toBe(1)
    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('does not count an aborted turn as failed', async () => {
    mockSendChatStream.mockRejectedValue(new DOMException('Aborted', 'AbortError'))

    const hook = await sendMessage('hi')

    // A stopped turn is neither a completion nor a failure: announcing either
    // would be telling the user something untrue.
    expect(hook.result.current.failedTurns).toBe(0)
    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('does not count a turn aborted before any delta as completed', async () => {
    mockSendChatStream.mockRejectedValue(new DOMException('Aborted', 'AbortError'))

    const hook = await sendMessage('hi')

    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('does not count a turn stopped mid-stream as completed', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Partial answer')
      throw new DOMException('Aborted', 'AbortError')
    })

    const hook = await sendMessage('hi')

    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('does not count a turn that produced no assistant content', async () => {
    mockSendChatStream.mockResolvedValue(resultFor(''))

    const hook = await sendMessage('hi')

    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('counts each completed turn separately', async () => {
    mockSendChatStream.mockResolvedValue(resultFor('answer'))
    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))

    await act(async () => { await hook.result.current.handleSend('first') })
    await act(async () => { await hook.result.current.handleSend('second') })

    expect(hook.result.current.completedTurns).toBe(2)
  })

  it('aborts the in-flight stream when the view unmounts', async () => {
    let capturedSignal: AbortSignal | undefined
    // A never-settling stream stands in for a live provider: the turn is only
    // ever released by the unmount cleanup, not by the promise resolving.
    mockSendChatStream.mockImplementation((request) => {
      capturedSignal = request.signal
      return new Promise<ChatResult>(() => undefined)
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })
    // Started, never awaited: the turn outlives this control flow and is
    // released only by unmount.
    void act(() => { void hook.result.current.handleSend() })
    await waitFor(() => { expect(capturedSignal).toBeDefined() })

    expect(capturedSignal?.aborted).toBe(false)
    hook.unmount()
    expect(capturedSignal?.aborted).toBe(true)
  })

  it('aborts on unmount only when a turn is in flight', () => {
    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    // No turn was ever started: unmounting must not throw and must not
    // fabricate an abort for work that never existed.
    expect(() => { hook.unmount() }).not.toThrow()
  })

  it('aborts stream when stop is called and re-enables composer', async () => {
    let capturedSignal: AbortSignal | undefined
    mockSendChatStream.mockImplementation((request) => {
      capturedSignal = request.signal
      return new Promise<ChatResult>((_resolve, reject) => {
        if (request.signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'))
          return
        }
        request.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })
    void act(() => { void hook.result.current.handleSend() })
    await waitFor(() => { expect(capturedSignal).toBeDefined() })

    expect(hook.result.current.isLoading).toBe(true)
    expect(capturedSignal?.aborted).toBe(false)

    act(() => { hook.result.current.stop() })

    await waitFor(() => { expect(hook.result.current.isLoading).toBe(false) })
    expect(capturedSignal?.aborted).toBe(true)
  })

  it('times out a silent provider, with no AbortSignal.any/timeout to lean on', async () => {
    // The timeout must not depend on `AbortSignal.any` (or `timeout`): those are
    // 2022/2024-baseline APIs, and on an engine missing them the previous
    // `any([signal, timeout])` composition dropped the timeout entirely, so a
    // provider that accepts and then goes silent hung the turn forever
    // (GitNexus on PR #923). Delete both before the request and prove it still
    // times out.
    const abortSignalStatics = AbortSignal as unknown as Record<string, unknown>
    const anyBackup = abortSignalStatics.any
    const timeoutBackup = abortSignalStatics.timeout
    delete abortSignalStatics.any
    delete abortSignalStatics.timeout

    let capturedSignal: AbortSignal | undefined
    mockSendChatStream.mockImplementation((request) => {
      capturedSignal = request.signal
      const { promise, reject } = Promise.withResolvers<ChatResult>()
      request.signal?.addEventListener('abort', () => {
        reject(request.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      })
      return promise
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })

    vi.useFakeTimers()
    try {
      let turn: Promise<void> | undefined
      await act(async () => {
        turn = hook.result.current.handleSend()
        // Mirrors the hook's REQUEST_TIMEOUT_MS contract, which the user-facing
        // copy pins at two minutes.
        await vi.advanceTimersByTimeAsync(120_000)
      })
      await act(async () => { await turn })
    } finally {
      vi.useRealTimers()
      abortSignalStatics.any = anyBackup
      abortSignalStatics.timeout = timeoutBackup
    }

    expect(capturedSignal?.aborted).toBe(true)
    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toBe(
      '[Error] The provider took too long to respond (2 minute limit).\n\nCheck your provider settings and try again.',
    )
    expect(hook.result.current.isLoading).toBe(false)
  })

  it('does not report a user-cancelled turn as a timeout', async () => {
    mockSendChatStream.mockImplementation((request) => {
      const { promise, reject } = Promise.withResolvers<ChatResult>()
      request.signal?.addEventListener('abort', () => {
        reject(request.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      })
      return promise
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })
    let turn: Promise<void> | undefined
    await act(async () => { turn = hook.result.current.handleSend() })

    act(() => { hook.result.current.stop() })
    await act(async () => { await turn })

    // An aborted turn keeps whatever streamed and adds nothing: no bubble, and
    // specifically no timeout copy.
    expect(hook.result.current.messages.map((m) => m.content).join('\n')).not.toContain('timed out')
  })

  it('sends the override text even when the composer input is empty (#846)', async () => {
    mockSendChatStream.mockResolvedValue(resultFor('chip answer'))
    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    await act(async () => { await hook.result.current.handleSend('Summarize the main entities.') })
    const userMessages = hook.result.current.messages.filter((m) => m.role === 'user')
    expect(userMessages.at(-1)?.content).toBe('Summarize the main entities.')
    expect(mockSendChatStream).toHaveBeenCalled()
  })

  it('assigns unique ids to user and assistant messages', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Chunk 1')
      onChunk(' Chunk 2')
      return resultFor('Chunk 1 Chunk 2')
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })

    await act(async () => {
      await hook.result.current.handleSend()
    })

    const messages = hook.result.current.messages
    const initialMsg = messages[0]
    const userMsg = messages[1]
    const assistantMsg = messages[2]

    expect(initialMsg.id).toBe('init-assistant')
    expect(userMsg.id).toBeDefined()
    expect(assistantMsg.id).toBeDefined()
    expect(userMsg.id).not.toBe(assistantMsg.id)
    expect(typeof userMsg.id).toBe('string')
    expect(typeof assistantMsg.id).toBe('string')
  })

  it('ignores deltas that arrive after Stop (plan 264 #13)', async () => {
    const deltas: { onChunk: ((chunk: string) => void) | null } = { onChunk: null }
    const { promise: firstDeltaSeen, resolve: markFirstDelta } = Promise.withResolvers<void>()
    const { promise: release, resolve: releaseStream } = Promise.withResolvers<ChatResult>()

    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      deltas.onChunk = onChunk
      onChunk('Before stop')
      markFirstDelta()
      return release
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = hook.result.current.handleSend() })
    await act(async () => { await firstDeltaSeen })

    act(() => { hook.result.current.stop() })
    // The provider keeps forwarding deltas until generation settles; none of
    // them may reach the transcript after the stop.
    act(() => { deltas.onChunk?.(' after stop') })
    releaseStream(resultFor('Before stop after stop'))
    await act(async () => { await pending })

    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toBe('Before stop')
  })

  it('does not let a superseded turn overwrite the newer turn state (plan 264 #13)', async () => {
    const turns: { onChunk: ((chunk: string) => void) | null }[] = []
    const releases: Array<(result: ChatResult) => void> = []

    mockSendChatStream.mockImplementation((_request, onChunk) => {
      turns.push({ onChunk })
      const { promise, resolve } = Promise.withResolvers<ChatResult>()
      releases.push(resolve)
      return promise
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('first') })
    let firstTurn: Promise<void> = Promise.resolve()
    act(() => { firstTurn = hook.result.current.handleSend() })
    await waitFor(() => { expect(turns).toHaveLength(1) })

    act(() => { turns[0]?.onChunk?.('A partial') })
    // B starts while A is still streaming: A is aborted but its provider
    // promise settles later. B's turn is not awaited here: it only settles
    // when its stream is released below.
    let secondTurn: Promise<void> = Promise.resolve()
    act(() => { secondTurn = hook.result.current.handleSend('second') })
    await waitFor(() => { expect(turns).toHaveLength(2) })
    expect(hook.result.current.isLoading).toBe(true)

    // A's late delta and late result must not touch B's bubble or loading.
    act(() => { turns[0]?.onChunk?.(' late A') })
    releases[0]?.(resultFor('A partial late A'))
    await act(async () => { await firstTurn })

    expect(hook.result.current.messages.some((m) => m.content.includes('late A'))).toBe(false)
    expect(hook.result.current.isLoading).toBe(true)

    act(() => { turns[1]?.onChunk?.('B answer') })
    releases[1]?.(resultFor('B answer'))
    await act(async () => { await secondTurn })
    await waitFor(() => { expect(hook.result.current.isLoading).toBe(false) })
    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toBe('B answer')
  })

  it('uses the latest history when a retry starts before the previous render commits (plan 264 #22)', async () => {
    const { promise: release, resolve: releaseStream } = Promise.withResolvers<ChatResult>()
    mockSendChatStream.mockReturnValue(release)
    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    const pending: Promise<void>[] = []

    act(() => {
      pending.push(hook.result.current.handleSend('first'))
      pending.push(hook.result.current.handleSend('second'))
    })

    await waitFor(() => { expect(mockBuildAugmentedMessagesAsync).toHaveBeenCalledTimes(1) })
    expect(mockBuildAugmentedMessagesAsync.mock.calls[0]?.[0]).toContainEqual(
      expect.objectContaining({ role: 'user', content: 'first' }),
    )
    expect(mockBuildAugmentedMessagesAsync.mock.calls[0]?.[1]).toBe('second')

    releaseStream(resultFor('second answer'))
    await act(async () => { await Promise.all(pending) })
  })

  it('attaches the turn retrieval trace to its assistant bubble (#1447)', async () => {
    mockBuildAugmentedMessagesAsync.mockResolvedValue({
      messages: [{ role: 'user', content: 'hi' }],
      trace: enabledTrace,
    })
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Atlas ships traces [dks:1a2b3c4d].')
      return resultFor('Atlas ships traces [dks:1a2b3c4d].')
    })

    const hook = await sendMessage('atlas')

    const last = hook.result.current.messages.at(-1)
    expect(last?.retrievalTrace).toEqual(enabledTrace)
    expect(last?.content).toContain('dks:1a2b3c4d')
  })

  it('keeps an augmentation-off trace instead of dropping the evidence state', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Answer without local context')
      return resultFor('Answer without local context')
    })

    const hook = await sendMessage('atlas')

    expect(hook.result.current.messages.at(-1)?.retrievalTrace).toEqual(disabledTrace)
  })

  it('keeps handleSend identity stable across streamed chunks (plan 264 #22)', async () => {
    const { promise: firstDeltaSeen, resolve: markFirstDelta } = Promise.withResolvers<void>()
    const { promise: secondDeltaSeen, resolve: markSecondDelta } = Promise.withResolvers<void>()
    const { promise: release, resolve: releaseStream } = Promise.withResolvers<ChatResult>()

    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Chunk 1')
      markFirstDelta()
      await secondDeltaSeen
      onChunk(' Chunk 2')
      return release
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = hook.result.current.handleSend() })
    await act(async () => { await firstDeltaSeen })
    const afterFirstChunk = hook.result.current.handleSend

    // The next chunk appends a message and re-renders; `handleSend` is
    // consumed by memoized children, so its identity must survive it.
    markSecondDelta()
    await waitFor(() => { expect(hook.result.current.messages.at(-1)?.content).toBe('Chunk 1 Chunk 2') })
    expect(hook.result.current.handleSend).toBe(afterFirstChunk)
    releaseStream(resultFor('Chunk 1 Chunk 2'))
    await act(async () => { await pending })
  })

  it('keeps the assistant id stable while the bubble is updated in place mid-stream (#928)', async () => {
    const { promise: firstDeltaSeen, resolve: markFirstDelta } = Promise.withResolvers<void>()
    const { promise: resumeStream, resolve: resume } = Promise.withResolvers<void>()

    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Chunk 1')
      markFirstDelta()
      await resumeStream
      onChunk(' Chunk 2')
      return resultFor('Chunk 1 Chunk 2')
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))
    act(() => { hook.result.current.setInput('hi') })
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = hook.result.current.handleSend() })

    // Held open mid-stream: the turn has emitted one delta but not finished.
    await act(async () => { await firstDeltaSeen })
    await waitFor(() => { expect(hook.result.current.messages).toHaveLength(3) })

    const midStreamAssistant = hook.result.current.messages.at(-1)
    expect(midStreamAssistant?.role).toBe('assistant')
    expect(midStreamAssistant?.content).toBe('Chunk 1')
    const midStreamId = midStreamAssistant?.id
    expect(midStreamId).toBeDefined()

    act(() => { resume() })
    await act(async () => { await pending })

    const finalAssistant = hook.result.current.messages.at(-1)
    expect(finalAssistant?.content).toBe('Chunk 1 Chunk 2')
    // Same message object identity chain: the second delta updated the bubble
    // in place rather than replacing it with a fresh id-less message.
    expect(finalAssistant?.id).toBe(midStreamId)
  })

  it('attaches reply metadata snapped at dispatch to a streamed reply', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hello')
      onChunk(' world')
      return resultFor('Hello world')
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.replyMeta).toEqual({
      provider: 'openrouter',
      requestedTarget: 'openrouter/auto',
      targetKind: 'router',
    })
  })

  it('attaches reply metadata to a fallback (non-streamed) reply', async () => {
    mockSendChatStream.mockResolvedValue(resultFor('A fallback answer'))

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openai/gpt-4o-mini' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.replyMeta).toEqual({
      provider: 'openrouter',
      requestedTarget: 'openai/gpt-4o-mini',
      targetKind: 'model',
    })
  })

  it('preserves reply metadata across streamed deltas', async () => {
    const { promise: firstDeltaSeen, resolve: markFirstDelta } = Promise.withResolvers<void>()
    const { promise: resumeStream, resolve: resume } = Promise.withResolvers<void>()

    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Chunk 1')
      markFirstDelta()
      await resumeStream
      onChunk(' Chunk 2')
      return resultFor('Chunk 1 Chunk 2')
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/free' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = hook.result.current.handleSend() })

    await act(async () => { await firstDeltaSeen })
    const midStream = hook.result.current.messages.at(-1)
    expect(midStream?.replyMeta?.requestedTarget).toBe('openrouter/free')

    act(() => { resume() })
    await act(async () => { await pending })

    const final = hook.result.current.messages.at(-1)
    expect(final?.replyMeta?.requestedTarget).toBe('openrouter/free')
    expect(final?.replyMeta?.provider).toBe('openrouter')
  })

  it('keeps reply metadata accurate after switching targets between turns', async () => {
    mockSendChatStream.mockResolvedValue(resultFor('answer'))

    interface SwitchProps {
      provider: 'openrouter' | 'local'
      model: string
    }

    const hook = renderHook(
      (props: SwitchProps) => useAiHarnessChat({ ...baseOptions, ...props }),
      { initialProps: { provider: 'openrouter', model: 'openrouter/auto' } as SwitchProps },
    )

    // Turn 1: routed answer via OpenRouter auto router.
    await act(async () => { await hook.result.current.handleSend('first') })

    // Switch to a local model.
    hook.rerender({ provider: 'local', model: 'onnx-community/Qwen2.5-0.5B-Instruct' })
    await act(async () => { await hook.result.current.handleSend('second') })

    // Switch back to a different router.
    hook.rerender({ provider: 'openrouter', model: 'openrouter/free' })
    await act(async () => { await hook.result.current.handleSend('third') })

    const assistants = hook.result.current.messages.filter((m) => m.role === 'assistant' && m.replyMeta)
    expect(assistants).toHaveLength(3)
    expect(assistants[0]?.replyMeta).toEqual({
      provider: 'openrouter',
      requestedTarget: 'openrouter/auto',
      targetKind: 'router',
    })
    expect(assistants[1]?.replyMeta).toEqual({
      provider: 'local',
      requestedTarget: 'onnx-community/Qwen2.5-0.5B-Instruct',
      targetKind: undefined,
    })
    expect(assistants[2]?.replyMeta).toEqual({
      provider: 'openrouter',
      requestedTarget: 'openrouter/free',
      targetKind: 'router',
    })
  })

  it('does not attach reply metadata to error bubbles', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSendChatStream.mockRejectedValue(new Error('provider exploded'))

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('[Error]')
    expect(last?.replyMeta).toBeUndefined()
    consoleSpy.mockRestore()
  })

  it('does not attach reply metadata to rate-limit bubbles', async () => {
    mockCanRequest.mockReturnValue({ allowed: false, retryAfterMs: 5000 })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.replyMeta).toBeUndefined()
  })

  it('does not attach reply metadata to timeout bubbles', async () => {
    const abortSignalStatics = AbortSignal as unknown as Record<string, unknown>
    const anyBackup = abortSignalStatics.any
    const timeoutBackup = abortSignalStatics.timeout
    delete abortSignalStatics.any
    delete abortSignalStatics.timeout

    mockSendChatStream.mockImplementation((request) => {
      const { promise, reject } = Promise.withResolvers<ChatResult>()
      request.signal?.addEventListener('abort', () => {
        reject(request.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      })
      return promise
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })

    vi.useFakeTimers()
    try {
      let turn: Promise<void> | undefined
      await act(async () => {
        turn = hook.result.current.handleSend()
        await vi.advanceTimersByTimeAsync(120_000)
      })
      await act(async () => { await turn })
    } finally {
      vi.useRealTimers()
      abortSignalStatics.any = anyBackup
      abortSignalStatics.timeout = timeoutBackup
    }

    const last = hook.result.current.messages.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('[Error]')
    expect(last?.replyMeta).toBeUndefined()
  })

  it('leaves legacy messages without metadata untouched', async () => {
    mockSendChatStream.mockResolvedValue(resultFor('answer'))

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions }))

    // The initial assistant message has no replyMeta (legacy/initial message).
    expect(hook.result.current.messages[0]?.replyMeta).toBeUndefined()

    await act(async () => { await hook.result.current.handleSend('hi') })

    // Initial message still has no metadata; only the new reply does.
    expect(hook.result.current.messages[0]?.replyMeta).toBeUndefined()
    const last = hook.result.current.messages.at(-1)
    expect(last?.replyMeta).toBeDefined()
  })

  it('does not invent a serving model from a router slug', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Routed answer')
      // The result reports the router slug as model (the requested target),
      // not an actual serving model. The metadata must not fabricate one.
      return { content: 'Routed answer', provider: 'openrouter', model: 'openrouter/auto' }
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.replyMeta?.requestedTarget).toBe('openrouter/auto')
    expect(last?.replyMeta?.targetKind).toBe('router')
    // No servingModel is set — it is never inferred from a router slug.
    expect(last?.replyMeta?.servingModel).toBeUndefined()
  })

  it('merges provider-reported attribution into replyMeta after stream settles (#1463)', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hello world')
      return {
        content: 'Hello world',
        provider: 'openrouter',
        model: 'openrouter/auto',
        attribution: {
          servingModel: 'openai/gpt-4o-mini',
          requestId: 'gen-abc123',
          usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          finishReason: 'stop',
        },
      }
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.replyMeta).toEqual({
      provider: 'openrouter',
      requestedTarget: 'openrouter/auto',
      targetKind: 'router',
      servingModel: 'openai/gpt-4o-mini',
      requestId: 'gen-abc123',
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      finishReason: 'stop',
    })
  })

  it('leaves replyMeta unchanged when result has no attribution (#1463)', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hello')
      return { content: 'Hello', provider: 'openrouter', model: 'openrouter/auto' }
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.replyMeta).toEqual({
      provider: 'openrouter',
      requestedTarget: 'openrouter/auto',
      targetKind: 'router',
    })
    expect(last?.replyMeta?.servingModel).toBeUndefined()
    expect(last?.replyMeta?.requestId).toBeUndefined()
    expect(last?.replyMeta?.usage).toBeUndefined()
    expect(last?.replyMeta?.finishReason).toBeUndefined()
  })

  it('merges partial attribution without fabricating absent fields (#1463)', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hi')
      return {
        content: 'Hi',
        provider: 'openrouter',
        model: 'openrouter/auto',
        attribution: {
          servingModel: 'openai/gpt-4o-mini',
          usage: { promptTokens: 42 },
        },
      }
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('hi') })
    await act(async () => { await hook.result.current.handleSend() })

    const last = hook.result.current.messages.at(-1)
    expect(last?.replyMeta?.servingModel).toBe('openai/gpt-4o-mini')
    expect(last?.replyMeta?.usage).toEqual({ promptTokens: 42 })
    expect(last?.replyMeta?.requestId).toBeUndefined()
    expect(last?.replyMeta?.finishReason).toBeUndefined()
    expect(last?.replyMeta?.usage?.totalTokens).toBeUndefined()
  })

  it('does not merge attribution into a superseded turn (#1463)', async () => {
    const turns: { onChunk: ((chunk: string) => void) | null }[] = []
    const releases: Array<(result: ChatResult) => void> = []

    mockSendChatStream.mockImplementation((_request, onChunk) => {
      turns.push({ onChunk })
      const { promise, resolve } = Promise.withResolvers<ChatResult>()
      releases.push(resolve)
      return promise
    })

    const hook = renderHook(() =>
      useAiHarnessChat({ ...baseOptions, provider: 'openrouter', model: 'openrouter/auto' }),
    )
    act(() => { hook.result.current.setInput('first') })
    let firstTurn: Promise<void> = Promise.resolve()
    act(() => { firstTurn = hook.result.current.handleSend() })
    await waitFor(() => { expect(turns).toHaveLength(1) })

    act(() => { turns[0]?.onChunk?.('A partial') })

    // B starts while A is still streaming: A is aborted but its provider
    // promise settles later with attribution that must NOT land on B's bubble.
    let secondTurn: Promise<void> = Promise.resolve()
    act(() => { secondTurn = hook.result.current.handleSend('second') })
    await waitFor(() => { expect(turns).toHaveLength(2) })

    // A's late result carries stale attribution — must not touch B's bubble.
    releases[0]?.({
      content: 'A partial',
      provider: 'openrouter',
      model: 'openrouter/auto',
      attribution: { requestId: 'gen-stale', servingModel: 'stale-model' },
    })
    await act(async () => { await firstTurn })

    act(() => { turns[1]?.onChunk?.('B answer') })
    releases[1]?.({
      content: 'B answer',
      provider: 'openrouter',
      model: 'openrouter/auto',
      attribution: { requestId: 'gen-fresh', servingModel: 'fresh-model' },
    })
    await act(async () => { await secondTurn })
    await waitFor(() => { expect(hook.result.current.isLoading).toBe(false) })

    const last = hook.result.current.messages.at(-1)
    expect(last?.content).toBe('B answer')
    expect(last?.replyMeta?.requestId).toBe('gen-fresh')
    expect(last?.replyMeta?.servingModel).toBe('fresh-model')
    // The stale attribution must not appear anywhere in the transcript.
    expect(
      hook.result.current.messages.some((m) => m.replyMeta?.requestId === 'gen-stale'),
    ).toBe(false)
  })

  // --- Session stream guard (#1446 PR 3) ---

  it('aborts the in-flight stream when the active session changes (#1446 PR 3)', async () => {
    let capturedSignal: AbortSignal | undefined
    // A never-settling stream stands in for a live provider.
    mockSendChatStream.mockImplementation((request) => {
      capturedSignal = request.signal
      return new Promise<ChatResult>(() => undefined)
    })

    const hook = renderHook(
      ({ activeSessionId }: { activeSessionId: string | null }) =>
        useAiHarnessChat({ ...baseOptions, activeSessionId }),
      { initialProps: { activeSessionId: 'session-a' } },
    )
    act(() => {
      hook.result.current.setInput('hi')
    })
    void act(() => {
      void hook.result.current.handleSend()
    })
    await waitFor(() => {
      expect(capturedSignal).toBeDefined()
    })
    expect(capturedSignal?.aborted).toBe(false)
    expect(hook.result.current.isLoading).toBe(true)

    hook.rerender({ activeSessionId: 'session-b' })

    expect(capturedSignal?.aborted).toBe(true)
    expect(hook.result.current.isLoading).toBe(false)
  })

  it('ignores deltas from the previous session after a switch (#1446 PR 3)', async () => {
    const turns: { onChunk: ((chunk: string) => void) | null }[] = []
    mockSendChatStream.mockImplementation((_request, onChunk) => {
      turns.push({ onChunk })
      return new Promise<ChatResult>(() => undefined)
    })

    const hook = renderHook(
      ({ activeSessionId }: { activeSessionId: string | null }) =>
        useAiHarnessChat({ ...baseOptions, activeSessionId }),
      { initialProps: { activeSessionId: 'session-a' } },
    )
    act(() => {
      hook.result.current.setInput('hi')
    })
    void act(() => {
      void hook.result.current.handleSend()
    })
    await waitFor(() => {
      expect(turns).toHaveLength(1)
    })

    // One delta lands while session A is active.
    act(() => {
      turns[0]?.onChunk?.('A partial')
    })
    expect(hook.result.current.messages.at(-1)?.content).toBe('A partial')

    // Switch to session B, loading B's transcript as the view does.
    act(() => {
      hook.result.current.setMessages([{ id: 'b', role: 'assistant', content: 'B history' }])
    })
    hook.rerender({ activeSessionId: 'session-b' })

    // A late delta from A's still-forwarding provider must not reach B's transcript.
    act(() => {
      turns[0]?.onChunk?.(' late A')
    })
    expect(hook.result.current.messages.some((m) => m.content.includes('late A'))).toBe(false)
    expect(hook.result.current.messages.at(-1)?.content).toBe('B history')
  })

  it('does not let a completion from session A leak into session B (#1446 PR 3)', async () => {
    const turns: { onChunk: ((chunk: string) => void) | null }[] = []
    const releases: Array<(result: ChatResult) => void> = []
    mockSendChatStream.mockImplementation((_request, onChunk) => {
      turns.push({ onChunk })
      const { promise, resolve } = Promise.withResolvers<ChatResult>()
      releases.push(resolve)
      return promise
    })

    const hook = renderHook(
      ({ activeSessionId }: { activeSessionId: string | null }) =>
        useAiHarnessChat({ ...baseOptions, activeSessionId }),
      { initialProps: { activeSessionId: 'session-a' } },
    )
    act(() => {
      hook.result.current.setInput('question A')
    })
    let turnA: Promise<void> = Promise.resolve()
    act(() => {
      turnA = hook.result.current.handleSend()
    })
    await waitFor(() => {
      expect(turns).toHaveLength(1)
    })
    act(() => {
      turns[0]?.onChunk?.('A answer')
    })

    // Switch to session B and load B's transcript, as the view does.
    act(() => {
      hook.result.current.setMessages([])
    })
    hook.rerender({ activeSessionId: 'session-b' })

    // A's stream settles late with a completion — it must not touch B's
    // transcript or the completed-turn signal.
    releases[0]?.(resultFor('A answer'))
    await act(async () => {
      await turnA
    })

    expect(hook.result.current.messages.some((m) => m.content.includes('A answer'))).toBe(false)
    expect(hook.result.current.completedTurns).toBe(0)
  })

  it('keeps the session guard neutral for an ephemeral (null) session', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('answer')
      return resultFor('answer')
    })

    const hook = renderHook(() => useAiHarnessChat({ ...baseOptions, activeSessionId: null }))
    await act(async () => {
      await hook.result.current.handleSend('hi')
    })

    expect(hook.result.current.messages.at(-1)?.content).toBe('answer')
    expect(hook.result.current.completedTurns).toBe(1)
  })
})
