import { z } from 'zod'
import type {
  ProviderAdapter,
  ChatRequest,
  ChatResult,
  ChatAttribution,
  ProviderId,
  OpenRouterTarget,
} from './types'
import { DEFAULT_OLLAMA_BASE_URL, OPENROUTER_DEFAULT_TARGETS } from './types'
import { localAdapter } from './local-adapter'
import { chromeAdapter } from './chrome-adapter'
import { toProviderMessages } from './provider-messages'
import { validateOllamaUrl } from './url-guard'
import { fetchProviderWithRetry, parseProviderResponse } from './provider-errors'
import {
  buildOpenRouterAttribution,
  buildOllamaAttribution,
  mergeAttribution,
} from './attribution'
import { AppError, ErrorCode } from '@/lib/errors'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for AI-provider streaming logs. */
const log = logger.child({ area: 'ai' })

export { validateOllamaUrl }

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
const APP_TITLE = 'Do Knowledge Studio'

/** Provider name used in diagnostic messages for OpenRouter failures. */
const OPENROUTER_LABEL = 'OpenRouter'

/** Provider name used in diagnostic messages for Ollama failures. */
const OLLAMA_LABEL = 'Ollama'


/**
 * Token usage as reported by OpenRouter. All fields optional and nullish:
 * OpenAI-compatible providers emit explicit `null` for unreported values,
 * which must parse without discarding the frame (#1463 review).
 */
const OpenRouterUsageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative().nullish(),
  completion_tokens: z.number().int().nonnegative().nullish(),
  total_tokens: z.number().int().nonnegative().nullish(),
}).nullish()

const OpenRouterResponseSchema = z.object({
  id: z.string().nullish(),
  model: z.string().nullish(),
  usage: OpenRouterUsageSchema,
  choices: z.array(
    z.object({
      message: z.object({ content: z.string() }).optional(),
      finish_reason: z.string().nullish(),
    }),
  ).optional(),
})

const OllamaResponseSchema = z.object({
  model: z.string().nullish(),
  message: z.object({ content: z.string() }).optional(),
  done_reason: z.string().nullish(),
  prompt_eval_count: z.number().int().nonnegative().nullish(),
  eval_count: z.number().int().nonnegative().nullish(),
})

const OllamaTagsSchema = z.object({
  models: z.array(z.object({ name: z.string() })).optional(),
})

const SseDeltaSchema = z.object({
  id: z.string().nullish(),
  model: z.string().nullish(),
  usage: OpenRouterUsageSchema,
  choices: z.array(z.object({
    // content is optional: final chunks carry finish_reason with an empty delta.
    // finish_reason is nullish: in-progress chunks emit explicit null (#1463).
    delta: z.object({ content: z.string().optional() }).optional(),
    finish_reason: z.string().nullish(),
  })).optional(),
})

const NdjsonChunkSchema = z.object({
  model: z.string().nullish(),
  message: z.object({ content: z.string() }).optional(),
  done_reason: z.string().nullish(),
  prompt_eval_count: z.number().int().nonnegative().nullish(),
  eval_count: z.number().int().nonnegative().nullish(),
})

/** Split buffer into lines, handling both LF and CRLF framings. */
const splitStreamLines = (buffer: string): { lines: string[]; rest: string } => {
  const normalized = buffer.split('\n')
  const rest = normalized.pop() ?? ''
  const lines = normalized.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
  return { lines, rest }
}

/** Read all text lines from a byte reader, flushing decoder + trailing buffer. */
export const readStreamLines = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> => {
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const split = splitStreamLines(buffer)
      buffer = split.rest
      for (const line of split.lines) onLine(line)
    }
    buffer += decoder.decode()
    if (buffer.length > 0) {
      const split = splitStreamLines(`${buffer}\n`)
      for (const line of split.lines) onLine(line)
    }
  } finally {
    reader.releaseLock()
  }
}

async function consumeSSE(
  response: Response,
  onChunk: (chunk: string) => void,
): Promise<{ content: string; attribution: ChatAttribution | undefined }> {
  const reader = response.body?.getReader()
  if (!reader) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'Provider returned no response body')
  let fullContent = ''
  let attribution: ChatAttribution | undefined
  const handleLine = (line: string): void => {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (data === '' || data === '[DONE]') return
    let raw: unknown
    try {
      raw = JSON.parse(data)
    } catch {
      log.warn('Skipping malformed SSE frame during streaming')
      return
    }
    const parsed = SseDeltaSchema.safeParse(raw)
    if (!parsed.success) {
      log.warn('Skipping malformed SSE frame during streaming')
      return
    }
    // Capture attribution from every frame; the final chunk carries usage
    // and finish_reason. Later defined fields supersede earlier ones (#1463).
    attribution = mergeAttribution(attribution, buildOpenRouterAttribution(parsed.data))
    const content = parsed.data.choices?.[0]?.delta?.content
    if (content) {
      fullContent += content
      onChunk(content)
    }
  }
  await readStreamLines(reader, handleLine)
  return { content: fullContent, attribution }
}

async function consumeNDJSON(
  response: Response,
  onChunk: (chunk: string) => void,
): Promise<{ content: string; attribution: ChatAttribution | undefined }> {
  const reader = response.body?.getReader()
  if (!reader) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'Provider returned no response body')
  let fullContent = ''
  let attribution: ChatAttribution | undefined
  const handleLine = (line: string): void => {
    if (!line.trim()) return
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      log.warn('Skipping malformed NDJSON frame during streaming')
      return
    }
    const parsed = NdjsonChunkSchema.safeParse(raw)
    if (!parsed.success) {
      log.warn('Skipping malformed NDJSON frame during streaming')
      return
    }
    // Ollama's final chunk carries done_reason and eval counts (#1463).
    attribution = mergeAttribution(attribution, buildOllamaAttribution(parsed.data))
    const content = parsed.data.message?.content
    if (content) {
      fullContent += content
      onChunk(content)
    }
  }
  await readStreamLines(reader, handleLine)
  return { content: fullContent, attribution }
}

/** Resolves a model slug (or an explicit target) to a full OpenRouter target. */
const resolveOpenRouterTarget = (model: string | OpenRouterTarget): OpenRouterTarget => {
  if (typeof model === 'object' && model !== null) {
    return model
  }
  const found = OPENROUTER_DEFAULT_TARGETS.find((t) => t.slug === model)
  if (found) return found
  return {
    kind: 'model',
    slug: model,
    display_name: model,
  }
}

/** A provider HTTP request: endpoint plus fetch init. */
export interface ProviderRequest {
  url: string
  init: RequestInit
}

/** Resolves an OpenRouter model slug and builds the shared request parts. */
const buildOpenRouterRequest = (request: ChatRequest, stream: boolean): ProviderRequest => {
  const { model, apiKey, messages } = request
  if (!apiKey) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'OpenRouter API key is required')

  const target = resolveOpenRouterTarget(model)
  const body: Record<string, unknown> = {
    model: target.slug,
    messages: toProviderMessages(messages),
  }
  if (stream) body.stream = true
  if (target.default_params) {
    Object.assign(body, target.default_params)
  }

  return {
    url: OPENROUTER_ENDPOINT,
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : '',
        'X-Title': APP_TITLE,
      },
      body: JSON.stringify(body),
    },
  }
}

/** Resolves the Ollama model slug and allowlist-validated base URL. */
const resolveOllamaTarget = (request: ChatRequest): { modelSlug: string; validatedUrl: string } => {
  const { model, ollamaBaseUrl = DEFAULT_OLLAMA_BASE_URL } = request
  return {
    modelSlug: typeof model === 'string' ? model : model.slug,
    validatedUrl: validateOllamaUrl(ollamaBaseUrl),
  }
}

/** Builds the shared Ollama request parts. */
const buildOllamaRequest = (request: ChatRequest, stream: boolean): ProviderRequest => {
  const { messages, ollamaCpuOnly = false } = request
  const { modelSlug, validatedUrl } = resolveOllamaTarget(request)

  const body: Record<string, unknown> = {
    model: modelSlug,
    messages: toProviderMessages(messages),
    stream,
  }
  if (ollamaCpuOnly) {
    body.options = { num_gpu: 0 }
  }

  return {
    // URL is allowlist-validated above; `redirect: 'error'` stops a permitted
    // host from bouncing the request to a public origin.
    url: `${validatedUrl}/api/chat`, // nosemgrep: rules.lgpl.javascript.ssrf.rule-node-ssrf
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
    },
  }
}

/**
 * Builds the HTTP request for a provider, shared by `send` and `sendStream` so
 * the two variants cannot drift (streaming differs only in the stream flag and
 * in how the response is consumed). Only OpenRouter and Ollama speak HTTP
 * here; the local and Chrome adapters implement their own transports.
 */
export const buildProviderRequest = (request: ChatRequest, stream: boolean): ProviderRequest => {
  switch (request.provider) {
    case 'openrouter':
      return buildOpenRouterRequest(request, stream)
    case 'ollama':
      return buildOllamaRequest(request, stream)
    default:
      throw new AppError(
        ErrorCode.AI_PROVIDER_ERROR,
        `${request.provider} does not use the HTTP request builder`,
      )
  }
}

class OpenRouterAdapter implements ProviderAdapter {
  readonly id: ProviderId = 'openrouter'
  readonly requiresKey = true

  async send(request: ChatRequest): Promise<ChatResult> {
    const { url, init } = buildProviderRequest(request, false)
    const res = await fetchProviderWithRetry({
      label: OPENROUTER_LABEL,
      url,
      init,
      signal: request.signal,
    })

    const data = await parseProviderResponse('OpenRouter', OpenRouterResponseSchema, res)
    const content = data.choices?.[0]?.message?.content
    if (!content) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'OpenRouter returned an empty response')
    const attribution = buildOpenRouterAttribution(data)
    return {
      content,
      provider: 'openrouter',
      model: resolveOpenRouterTarget(request.model).slug,
      ...(attribution !== undefined ? { attribution } : {}),
    }
  }

  async sendStream(
    request: ChatRequest,
    onChunk: (chunk: string) => void,
  ): Promise<ChatResult> {
    const { url, init } = buildProviderRequest(request, true)
    const res = await fetchProviderWithRetry({
      label: OPENROUTER_LABEL,
      url,
      init,
      signal: request.signal,
    })

    const { content, attribution } = await consumeSSE(res, onChunk)
    if (!content) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'OpenRouter returned an empty response')
    return {
      content,
      provider: 'openrouter',
      model: resolveOpenRouterTarget(request.model).slug,
      ...(attribution !== undefined ? { attribution } : {}),
    }
  }
}

class OllamaAdapter implements ProviderAdapter {
  readonly id: ProviderId = 'ollama'
  readonly requiresKey = false

  async send(request: ChatRequest): Promise<ChatResult> {
    const { url, init } = buildProviderRequest(request, false)
    const res = await fetchProviderWithRetry({
      label: OLLAMA_LABEL,
      url,
      init,
      signal: request.signal,
    })

    const data = await parseProviderResponse('Ollama', OllamaResponseSchema, res)
    const content = data.message?.content
    if (!content) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'Ollama returned an empty response')
    const attribution = buildOllamaAttribution(data)
    return {
      content,
      provider: 'ollama',
      model: resolveOllamaTarget(request).modelSlug,
      ...(attribution !== undefined ? { attribution } : {}),
    }
  }

  async sendStream(
    request: ChatRequest,
    onChunk: (chunk: string) => void,
  ): Promise<ChatResult> {
    const { url, init } = buildProviderRequest(request, true)
    const res = await fetchProviderWithRetry({
      label: OLLAMA_LABEL,
      url,
      init,
      signal: request.signal,
    })

    const { content, attribution } = await consumeNDJSON(res, onChunk)
    if (!content) throw new AppError(ErrorCode.AI_PROVIDER_ERROR, 'Ollama returned an empty response')
    return {
      content,
      provider: 'ollama',
      model: resolveOllamaTarget(request).modelSlug,
      ...(attribution !== undefined ? { attribution } : {}),
    }
  }
}

const adapters: Record<ProviderId, ProviderAdapter> = {
  openrouter: new OpenRouterAdapter(),
  ollama: new OllamaAdapter(),
  local: localAdapter,
  'chrome-ai': chromeAdapter,
}

/** Return the provider adapter for the given provider ID. */
export const getAdapter = (provider: ProviderId): ProviderAdapter => {
  return adapters[provider]
}

/** Send a single-shot chat request to the specified provider. */
export const sendChat = (request: ChatRequest): Promise<ChatResult> => {
  const adapter = getAdapter(request.provider)
  return adapter.send(request)
}

/** Send a streaming chat request, invoking onChunk for each content delta. */
export const sendChatStream = (
  request: ChatRequest,
  onChunk: (chunk: string) => void,
): Promise<ChatResult> => {
  const adapter = getAdapter(request.provider)
  return adapter.sendStream(request, onChunk)
}

/**
 * Budget for the local Ollama tags probe. A wedged daemon must not hang the
 * settings panel, so every probe is bounded rather than left to the network
 * stack's default patience.
 */
const OLLAMA_TAGS_TIMEOUT_MS = 10_000

/**
 * Lists the models a local Ollama daemon advertises.
 *
 * The timeout is armed with `setTimeout` + `AbortController` rather than
 * `AbortSignal.timeout` on purpose: the chat turn's own timeout avoids those
 * newer signal APIs because supported engines may lack them, and a bare
 * `AbortSignal.timeout` call would throw before the probe could even start
 * (GitNexus on PR #923).
 */
export const fetchOllamaModels = async (
  baseUrl: string = DEFAULT_OLLAMA_BASE_URL,
): Promise<string[]> => {
  const validatedUrl = validateOllamaUrl(baseUrl)
  const controller = new AbortController()
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException('Ollama model list request timed out', 'TimeoutError'))
  }, OLLAMA_TAGS_TIMEOUT_MS)
  try {
    // The URL is allowlist-validated above and `redirect: 'error'` blocks a
    // permitted host bouncing the request to a public origin. Semgrep only
    // honours a suppression on the matched line or the line immediately above
    // it, so the directive trails this one rather than sitting on its own line.
    const res = await fetch(`${validatedUrl}/api/tags`, { signal: controller.signal, redirect: 'error' }) // nosemgrep: rules.lgpl.javascript.ssrf.rule-node-ssrf
    if (!res.ok) throw new Error(`Ollama tags error ${res.status}`)
    const data = await parseProviderResponse('Ollama tags', OllamaTagsSchema, res)
    return data.models?.map((m) => m.name) ?? []
  } finally {
    clearTimeout(timeoutId)
  }
}
