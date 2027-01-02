import type { RetrievalTrace } from './retrieval-trace'

/** Supported AI provider identifiers. */
export type ProviderId = 'openrouter' | 'ollama' | 'local' | 'chrome-ai'

/** Discriminator for OpenRouter target kinds. */
export type OpenRouterTargetKind = 'model' | 'router'

/**
 * Provider-reported attribution for a completed chat turn (#1463).
 *
 * Every field is optional and only set when the provider explicitly reports
 * it. Missing or malformed fields are dropped without invalidating content.
 * Nothing here is inferred, estimated, or fabricated — `servingModel` is
 * never derived from a router slug, and token counts are never synthesized
 * for providers that omit usage.
 *
 * Privacy: this record never carries secrets, prompt content, or raw
 * provider bodies. It is safe to persist and display.
 */
export interface ChatAttribution {
  /** Actual serving model, only when explicitly reported by the provider. */
  servingModel?: string
  /** Provider request ID, when reported. */
  requestId?: string
  /** Token usage, only when reported. Never fabricated. */
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
  /** Stream completion reason (e.g. 'stop', 'length'), when reported. */
  finishReason?: string
}

/**
 * Minimal reply attribution snapshotted at dispatch time.
 *
 * UI-only metadata: `toProviderMessages` strips it before any outbound
 * request, so it never reaches a provider. It records what the user asked
 * for, not what the provider actually ran — `servingModel` is only set when
 * the provider explicitly reports it, and is never inferred from a router
 * slug.
 */
export interface ChatReplyMeta {
  /** Provider that produced this reply. */
  provider: ProviderId
  /** The model or router slug the user requested at dispatch time. */
  requestedTarget: string
  /** Whether the requested target is a router or a concrete model (OpenRouter only). */
  targetKind?: OpenRouterTargetKind
  /**
   * Actual serving model, only when explicitly reported by the provider.
   * Never inferred from a router slug.
   */
  servingModel?: string
  /** Provider request ID, when reported (#1463). */
  requestId?: string
  /** Token usage, only when reported (#1463). */
  usage?: ChatAttribution['usage']
  /** Stream completion reason, when reported (#1463). */
  finishReason?: string
}

/** Chat message with role and content for AI conversation. */
export interface ChatMessage {
  id?: string
  role: 'system' | 'user' | 'assistant'
  content: string
  /** UI-only reply attribution; stripped by `toProviderMessages` before sending. */
  replyMeta?: ChatReplyMeta
  /**
   * UI-only retrieval-selection record for this assistant turn (#1447).
   * Carries record ids, scores and the excerpts the prompt already received;
   * never provider secrets. Stripped by `toProviderMessages`, never persisted.
   */
  retrievalTrace?: RetrievalTrace
  /**
   * True when this assistant turn was interrupted mid-stream (aborted by
   * session switch, unmount, or reload before completion). The UI shows an
   * explicit "Interrupted" state with Retry — never auto-resumes (#1446 audit).
   */
  interrupted?: boolean
}

/** An OpenRouter model or router target with display metadata. */
export interface OpenRouterTarget {
  kind: OpenRouterTargetKind
  slug: string
  display_name: string
  description?: string
  default_params?: Record<string, unknown>
}

/** Built-in OpenRouter smart router targets. */
export const OPENROUTER_ROUTERS: OpenRouterTarget[] = [
  {
    kind: 'router',
    slug: 'openrouter/auto',
    display_name: 'Auto Router',
    description: 'Automatic best-model selection based on prompt requirements and prompt complexity.',
  },
  {
    kind: 'router',
    slug: 'openrouter/free',
    display_name: 'Free Models Router',
    description: 'Cost-optimized routing that routes only to free models on OpenRouter.',
  },
  {
    kind: 'router',
    slug: 'openrouter/fusion',
    display_name: 'Fusion Router',
    description: 'Multi-model deliberation and judge panel that aggregates several model responses into a single high-quality output.',
  },
  {
    kind: 'router',
    slug: 'openrouter/pareto',
    display_name: 'Pareto Router',
    description: 'Coding and instruction-following score-based routing to achieve the best trade-off between speed and performance.',
  },
  {
    kind: 'router',
    slug: 'openrouter/body-builder',
    display_name: 'Body Builder',
    description: 'Dynamic weights and custom parameter router that maps requests to optimized model targets.',
  },
  {
    kind: 'router',
    slug: 'openrouter/flavor-latest',
    display_name: 'Latest Model Resolution',
    description: 'Family-latest style resolution slug (e.g. automatically routes to the latest model in a family).',
  },
]

/** Pre-configured OpenRouter model targets. */
export const OPENROUTER_MODELS: OpenRouterTarget[] = [
  {
    kind: 'model',
    slug: 'openai/gpt-4o-mini',
    display_name: 'GPT-4o Mini',
    description: 'Fast, lightweight and cost-efficient intelligence for everyday tasks.',
  },
  {
    kind: 'model',
    slug: 'anthropic/claude-3.5-sonnet',
    display_name: 'Claude 3.5 Sonnet',
    description: 'State-of-the-art model with exceptional coding, reasoning, and analysis capabilities.',
  },
  {
    kind: 'model',
    slug: 'meta-llama/llama-3.3-70b-instruct:free',
    display_name: 'Llama 3.3 70B Instruct (Free)',
    description: 'Highly capable open-weight instruction-tuned model, served for free.',
  },
]

/** Combined list of all default OpenRouter targets (routers + models). */
export const OPENROUTER_DEFAULT_TARGETS: OpenRouterTarget[] = [
  ...OPENROUTER_ROUTERS,
  ...OPENROUTER_MODELS,
]

/** Provider id for the fully-offline, in-browser transformers.js provider. */
export const LOCAL_PROVIDER_ID = 'local' as const

/** Provider id for Chrome's built-in Prompt API (Gemini Nano, on-device). */
export const CHROME_AI_PROVIDER_ID = 'chrome-ai' as const

/** Parameters for a chat completion request. */
export interface ChatRequest {
  provider: ProviderId
  model: string | OpenRouterTarget
  apiKey: string
  messages: ChatMessage[]
  signal?: AbortSignal
  ollamaCpuOnly?: boolean
  ollamaBaseUrl?: string
  /** Inference device for the in-browser 'local' provider: 'wasm' (default) or 'webgpu'. */
  localDevice?: 'wasm' | 'webgpu'
}

/** Result returned by a chat completion call. */
export interface ChatResult {
  content: string
  provider: ProviderId
  model: string
  /** Provider-reported attribution; absent when the provider omits it (#1463). */
  attribution?: ChatAttribution
}

/** Interface for provider-specific chat adapters. */
export interface ProviderAdapter {
  readonly id: ProviderId
  readonly requiresKey: boolean
  send(request: ChatRequest): Promise<ChatResult>
  sendStream(
    request: ChatRequest,
    onChunk: (chunk: string) => void,
  ): Promise<ChatResult>
}

/** Human-readable labels for each provider. */
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  openrouter: 'OpenRouter',
  ollama: 'Ollama (local)',
  local: 'Local (in-browser)',
  'chrome-ai': 'Chrome built-in AI (on-device)',
}

/**
 * Default model slugs for the local Ollama provider.
 *
 * The two small models lead the list because the provider's "CPU only" setting
 * sends `num_gpu: 0` (see `OllamaAdapter`), and a 7-8B model on CPU is
 * impractically slow — `qwen2.5:0.5b` (~400 MB) and `smollm2:360m` (~730 MB)
 * answer in seconds on CPU. Tags verified against the Ollama library.
 */
export const OLLAMA_DEFAULT_MODELS = [
  'qwen2.5:0.5b',
  'smollm2:360m',
  'llama3',
  'mistral',
  'qwen2.5',
  'gemma2',
]

/** Default model selected for each provider. */
export const DEFAULT_MODEL: Record<ProviderId, string> = {
  openrouter: 'openrouter/free',
  ollama: 'llama3',
  local: 'onnx-community/Qwen2.5-0.5B-Instruct',
  'chrome-ai': 'gemini-nano',
}

/** Default base URL for a local Ollama instance. */
export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434'
