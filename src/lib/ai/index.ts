export type {
  ProviderId,
  ChatMessage,
  ChatReplyMeta,
  ChatAttribution,
  ChatRequest,
  ChatResult,
  ProviderAdapter,
  OpenRouterTargetKind,
  OpenRouterTarget,
} from './types'

export {
  PROVIDER_LABELS,
  OLLAMA_DEFAULT_MODELS,
  DEFAULT_MODEL,
  DEFAULT_OLLAMA_BASE_URL,
  OPENROUTER_ROUTERS,
  OPENROUTER_MODELS,
  OPENROUTER_DEFAULT_TARGETS,
  LOCAL_PROVIDER_ID,
  CHROME_AI_PROVIDER_ID,
} from './types'

export { getAdapter, sendChat, sendChatStream, fetchOllamaModels } from './providers'
export { toProviderMessages } from './provider-messages'
export type { ProviderMessage } from './provider-messages'
export { localAdapter, DEFAULT_LOCAL_MODELS, LOCAL_DEFAULT_DEVICE } from './local-adapter'
export { chromeAdapter, isChromeAIAvailable, getChromeAIAvailability } from './chrome-adapter'
export type { ChromeAIAvailability, ChromeAISession } from './chrome-adapter'
export { validateOllamaUrl } from './url-guard'
export type { LocalModelOption } from './local-adapter'
export {
  buildSystemPrompt,
  buildContextPrompt,
  buildMessages,
  buildAugmentedMessages,
  buildSystemPromptAsync,
  buildContextPromptAsync,
  buildMessagesAsync,
  buildAugmentedMessagesAsync,
} from './context'
export type { AugmentedMessages } from './context'
export {
  CITATION_TOKEN_PREFIX,
  RETRIEVAL_OVERSAMPLE,
  buildRetrievalTrace,
  buildDisabledRetrievalTrace,
  citationTokenFor,
  formatIncludedSources,
  formatRetrievedSourceLine,
  formatScore,
  neutralizeCitationTokens,
} from './retrieval-trace'
export type {
  RetrievalMode,
  RetrievalSignal,
  RetrievalSourceKind,
  RetrievalTrace,
  RetrievedSource,
  ResearchTraceEntry,
} from './retrieval-trace'
export {
  citedResearchUrls,
  resolveAnswerCitations,
  segmentAnswerCitations,
} from './citation-resolver'
export type {
  AnswerCitationReport,
  AnswerSegment,
  CitationFailureReason,
  CitationOccurrence,
  CitationStatus,
  CitedToken,
  ResolveCitationOptions,
} from './citation-resolver'
export { useRateLimiter } from './use-rate-limiter'
export type { RateLimitDecision } from './use-rate-limiter'
