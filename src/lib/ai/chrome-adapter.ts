import { isAbortError } from '@/lib/abort'
import type { ChatRequest, ChatResult, ProviderAdapter, ProviderId } from './types'
import { toProviderMessages } from './provider-messages'
import { AppError, ErrorCode } from '@/lib/errors'

/**
 * Chrome Built-in AI provider (Issue #1215, Prompt API / Gemini Nano).
 *
 * Zero-download local inference where the browser ships it — no model
 * weights, no remote calls, no Ollama install. On-device and opt-in, so it
 * fits the same privacy posture as the in-browser transformers.js provider.
 *
 * Capability-gated: the provider picker disables the option while
 * {@link isChromeAIAvailable} resolves false, and any other state throws a
 * typed `AppError` with recovery copy instead of the browser's raw TypeError.
 *
 * Official docs: https://developer.chrome.com/docs/ai/prompt-api
 * Structured output: https://developer.chrome.com/docs/ai/structured-output-for-prompt-api
 * Availability states: https://developer.chrome.com/docs/ai/get-started
 */

/** Availability states returned by `LanguageModel.availability()`. */
export type ChromeAIAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable'

/** Minimal structural surface of a Prompt API session. */
export interface ChromeAISession {
  prompt: (input: string, options?: { signal?: AbortSignal }) => Promise<string>
  promptStreaming?: (
    input: string,
    options?: { signal?: AbortSignal },
  ) => AsyncIterable<string> | ReadableStream<string>
  destroy?: () => void
}

/** Minimal structural surface of the browser's `LanguageModel` namespace. */
export interface ChromeAILanguageModel {
  availability: (options?: Record<string, unknown>) => Promise<ChromeAIAvailability>
  create: (options?: {
    signal?: AbortSignal
    initialPrompts?: { role: string; content: string }[]
  }) => Promise<ChromeAISession>
}

/** Reads the browser's Prompt API namespace without touching it at import. */
const languageModel = (): ChromeAILanguageModel | null => {
  const scope = globalThis as {
    LanguageModel?: ChromeAILanguageModel
  }
  return scope.LanguageModel ?? null
}

/**
 * True when the Prompt API can run on this browser right now.
 *
 * `downloadable`/`downloading` count as unavailable: creating a session then
 * would trigger a multi-GB download, which must stay behind explicit user
 * action, not a harness turn. SSR/Node-safe: no `LanguageModel` means false.
 */
export const isChromeAIAvailable = async (): Promise<boolean> => {
  try {
    const model = languageModel()
    if (!model) return false
    return (await model.availability()) === 'available'
  } catch {
    return false
  }
}

/** Current availability state, or `unavailable` when the API is absent. */
export const getChromeAIAvailability = async (): Promise<ChromeAIAvailability> => {
  try {
    const model = languageModel()
    if (!model) return 'unavailable'
    return await model.availability()
  } catch {
    return 'unavailable'
  }
}

const CHROME_AI_LABEL = 'Chrome built-in AI'

/** Maps a Prompt API failure to the harness error taxonomy. */
const toChromeAIError = (error: unknown): AppError => {
  if (isAbortError(error)) throw error
  if (error instanceof AppError) return error
  const detail = error instanceof Error ? error.message : String(error)
  return new AppError(ErrorCode.AI_PROVIDER_UNREACHABLE, `${CHROME_AI_LABEL} error: ${detail}`, {
    cause: error,
  })
}

/** Throws when the generated text is empty (a provider failure, not a reply). */
const requireContent = (content: string): string => {
  if (!content) {
    throw new AppError(ErrorCode.AI_PROVIDER_ERROR, `${CHROME_AI_LABEL} returned an empty response`)
  }
  return content
}

/** Flattens harness messages to one Prompt API input string. */
const toPromptInput = (request: ChatRequest): string =>
  toProviderMessages(request.messages)
    .map((message) => `${message.role}: ${message.content}`)
    .join('\n\n')

/** Creates a session, throwing a typed error when the API is not ready. */
const createSession = async (signal?: AbortSignal): Promise<ChromeAISession> => {
  const model = languageModel()
  if (!model) {
    throw new AppError(
      ErrorCode.AI_PROVIDER_UNREACHABLE,
      `${CHROME_AI_LABEL} is not available in this browser (Chrome/Edge with Gemini Nano only)`,
    )
  }
  try {
    const availability = await model.availability()
    if (availability !== 'available') {
      throw new AppError(
        ErrorCode.AI_PROVIDER_UNREACHABLE,
        `${CHROME_AI_LABEL} is ${availability} on this device`,
        { cause: { availability } },
      )
    }
    return await model.create(signal ? { signal } : undefined)
  } catch (error) {
    throw toChromeAIError(error)
  }
}

/** Adapter that runs Gemini Nano through the browser Prompt API. */
class ChromeAdapter implements ProviderAdapter {
  readonly id: ProviderId = 'chrome-ai'
  readonly requiresKey = false

  async send(request: ChatRequest): Promise<ChatResult> {
    const session = await createSession(request.signal)
    try {
      const content = requireContent(
        await session.prompt(toPromptInput(request), { signal: request.signal }),
      )
      return { content, provider: this.id, model: 'gemini-nano' }
    } catch (error) {
      throw toChromeAIError(error)
    } finally {
      session.destroy?.()
    }
  }

  async sendStream(
    request: ChatRequest,
    onChunk: (chunk: string) => void,
  ): Promise<ChatResult> {
    const session = await createSession(request.signal)
    try {
      // One session per turn: when `promptStreaming` is absent the same session
      // answers via `prompt()` instead of `send()` creating a second one.
      if (typeof session.promptStreaming !== 'function') {
        const content = requireContent(
          await session.prompt(toPromptInput(request), { signal: request.signal }),
        )
        return { content, provider: this.id, model: 'gemini-nano' }
      }
      let fullContent = ''
      const stream = session.promptStreaming(toPromptInput(request), { signal: request.signal })
      const chunks: AsyncIterable<string> =
        Symbol.asyncIterator in Object(stream)
          ? (stream as AsyncIterable<string>)
          : (async function* emit(): AsyncGenerator<string> {
              const reader = (stream as ReadableStream<string>).getReader()
              try {
                for (;;) {
                  const { done, value } = await reader.read()
                  if (done) return
                  yield value
                }
              } finally {
                reader.releaseLock()
              }
            })()
      for await (const chunk of chunks) {
        fullContent += chunk
        onChunk(chunk)
      }
      return { content: requireContent(fullContent), provider: this.id, model: 'gemini-nano' }
    } catch (error) {
      throw toChromeAIError(error)
    } finally {
      session.destroy?.()
    }
  }
}

/** Shared Chrome Built-in AI adapter instance. */
export const chromeAdapter: ProviderAdapter = new ChromeAdapter()
