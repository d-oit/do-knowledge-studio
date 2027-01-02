import { makeT } from '@/lib/i18n/t'

/**
 * AI Harness / in-browser local LLM (N6) message scope.
 *
 * New user-facing strings for the 'local' (transformers.js) provider live
 * here (AGENTS.md: never hardcode user-facing strings). The canonical
 * machine-facing provider label constant in `@/lib/ai/types` mirrors
 * `ai.settings.provider.local.label` for programmatic consumers.
 */
const messages = {
  'ai.settings.provider.local.label': 'Local (in-browser)',
  'ai.settings.local.device.label': 'Inference device',
  'ai.settings.local.device.cpu': 'CPU (WASM) — Default',
  'ai.settings.local.device.gpu': 'WebGPU (GPU acceleration — Optional)',
  'ai.settings.local.device.description':
    'Runs on CPU by default. Enable WebGPU only if your device and browser support GPU compute shaders.',
  'ai.settings.ollama.baseUrl.invalid': 'Enter a localhost or .local hostname.',
  'ai.settings.local.downloadHint':
    'First use downloads the model from the Hugging Face Hub (needs a network connection once). Afterwards it runs fully offline — the model stays in your browser.',
  'ai.local.error.loadFailed': (model: string, reason: string) =>
    `The offline model "${model}" could not be loaded. The first use downloads it from the Hugging Face Hub (needs a network connection once); afterwards it runs fully offline. If you were offline, connect once to download the model, then retry. Reason: ${reason}`,
  'ai.local.error.empty': 'The local model returned an empty response.',
  'ai.chat.error.unauthorized': 'Your API key was rejected — check it in settings.',
  'ai.chat.error.rateLimited': 'The provider is rate-limiting requests — wait and retry.',
  'ai.chat.error.network': 'Cannot reach the provider — check your connection or provider settings.',
  'ai.chat.error.timeout': 'The provider took too long to respond (2 minute limit).',
  'ai.chat.error.unexpected': 'The provider returned an unexpected error.',
  'ai.chat.error.hint': 'Check your provider settings and try again.',
  'ai.chat.error.missingKey': 'Set an API key in settings to send messages.',
  /** Interrupted stream state (#1446 audit follow-up). */
  'ai.chat.interrupted': 'Interrupted',
  'ai.chat.interruptedHint': 'This response was cut off. Retry to regenerate it.',
  'ai.chat.retry': 'Retry',
  'ai.chat.fetch.urls': (count: string) => `Fetching ${count} URL(s)…`,
  'ai.chat.fetch.urlsFailed': (count: string) => `Failed to fetch ${count} URL(s)`,
  'ai.harness.models.found': (count: string) => `Found ${count} Ollama models`,
  'ai.harness.models.fetchFailed': (detail: string) => `Failed to fetch Ollama models: ${detail}`,
  /** Welcome panel heading. */
  'ai.chat.welcome.title': 'Ask your library',
  /** Welcome panel description. */
  'ai.chat.welcome.description':
    'Ask questions about your library, find connections, or start a synthesis. Your content stays in this browser.',
  /** Heading above the capability list. */
  'ai.chat.capabilities.label': 'What you can ask',
  'ai.chat.capabilities.search': 'Search notes, people, projects, and claims in this browser',
  'ai.chat.capabilities.synthesize': 'Synthesize connections across your local knowledge base',
  'ai.chat.capabilities.sources': 'Show the local items used to support each answer',
  /** Heading above the welcome prompt suggestions. */
  'ai.chat.suggestions.label': 'Try a prompt',
  /** Prefix before the suggestion chips above the input bar. */
  'ai.chat.suggestions.suffixLabel': 'Try:',
  'ai.chat.suggestions.summarize.label': 'Summarize recent projects',
  'ai.chat.suggestions.summarize.query': 'Give me a summary of the projects in my library.',
  'ai.chat.suggestions.people.label': 'Key people',
  'ai.chat.suggestions.people.query': 'Who are the key people in my knowledge base?',
  'ai.chat.suggestions.triz.label': 'What is TRIZ useful for?',
  'ai.chat.suggestions.triz.query': 'What is the TRIZ contradiction matrix useful for?',
  /** Accessible label of the typing indicator. */
  'ai.chat.typing.aria': 'Assistant is typing',
  /** Status chip shown when the local search engine is active. */
  'ai.chat.status.localSearch': 'Local search active',
  /** Keyboard hint below the chat input. */
  'ai.chat.input.shortcutHint': 'Enter to send · Shift+Enter for newline',
  /** Placeholder of the chat input. */
  'ai.chat.input.placeholder': 'Ask about your library, or request a synthesis…',
  /** Accessible label of the chat input. */
  'ai.chat.input.ariaLabel': 'Chat message',
  /** Accessible label and tooltip of the send button. */
  'ai.chat.send.label': 'Send message',
  /** Accessible label and tooltip of the clear-history button. */
  'ai.chat.clear.label': 'Clear chat history',
  /** Visible label of the clear-history button. */
  'ai.chat.clear.button': 'Clear',
  /** Screen-reader prefixes for message roles. */
  'ai.chat.roles.user': 'You: ',
  'ai.chat.roles.assistant': 'Assistant: ',
  /** Citation toggle label; count is interpolated. */
  'ai.chat.citations.used': (count: string) =>
    `Used ${count} local ${count === '1' ? 'item' : 'items'}`,
  /** First-use card heading when the provider needs an API key. */
  'ai.harness.providerSetup.title': 'Connect an AI provider',
  /** First-use card explanation of where prompts and library data go. */
  'ai.harness.providerSetup.description':
    'Add an API key to ask a hosted model, or switch to Ollama for a local model. Your prompt is sent to the selected provider; your library stays in this browser until you choose to include local context in a request.',
  /** First-use card note about local augmentation. */
  'ai.harness.providerSetup.contextNote':
    'With local augmentation on, selected notes and claims are included in requests. Turn it off to send only your prompt.',
  /** Badge: local knowledge stays available. */
  'ai.harness.providerSetup.localKnowledge': 'Local knowledge stays available',
  /** Badge: settings save automatically. */
  'ai.harness.providerSetup.autoSave': 'Settings save automatically',
  /** Action that opens provider settings. */
  'ai.harness.providerSetup.openSettings': 'Open provider settings',
  /** Heading prefix for the AI Harness prompt suggestions. */
  'ai.harness.suggestions.label': 'Try asking',
  /** Placeholder of the AI Harness input. */
  'ai.harness.input.placeholder': 'Ask the AI agent…',
  /** Accessible label of the AI Harness input. */
  'ai.harness.input.ariaLabel': 'AI agent message',
  /** Accessible label and tooltip of the stop button. */
  'ai.harness.stop': 'Stop generating',
  /** Accessible label and tooltip of the send button. */
  'ai.harness.send': 'Send',
  /** Cooldown notice after rate limiting; seconds interpolated. */
  'ai.harness.cooldown': (seconds: string) => `Wait ${seconds}s before sending again`,
  /** Heading of the provider settings panel. */
  'ai.settings.panel.title': 'Provider',
  /** Field label: local database connection state. */
  'ai.settings.field.connectDatabase': 'Connect Local Database',
  /** Field value: local database connected; entity count interpolated. */
  'ai.settings.field.connected': (count: string) => `Connected · ${count} entities`,
  /** Field label: provider selector. */
  'ai.settings.field.provider': 'Provider',
  /** Field label: engine/model selector. */
  'ai.settings.field.engine': 'Engine',
  /** Provider option suffix when unavailable in this browser; label interpolated. */
  'ai.settings.field.unavailable': (label: string) => `${label} (not available in this browser)`,
  /** Placeholder of the custom engine/model input. */
  'ai.settings.engine.customPlaceholder': 'Or type a custom engine or model slug',
  /** Accessible label of the custom engine/model input. */
  'ai.settings.engine.customAria': 'Custom engine or model slug',
  /** Accessible label of the refresh Ollama models button. */
  'ai.settings.engine.refreshOllama': 'Refresh Ollama models',
  /** Option label for the Chrome built-in model. */
  'ai.settings.engine.option.geminiNano': 'Gemini Nano (on-device)',
  /** Engine option group: router models. */
  'ai.settings.engine.group.routers': 'Routers',
  /** Engine option group: concrete models. */
  'ai.settings.engine.group.models': 'Concrete Models',
  /** Field label: API key. */
  'ai.settings.apiKey.label': 'API Key',
  /** Accessible label while the API key is hidden. */
  'ai.settings.apiKey.show': 'Show API key',
  /** Accessible label while the API key is visible. */
  'ai.settings.apiKey.hide': 'Hide API key',
  /** Visible button label to reveal the API key. */
  'ai.settings.apiKey.buttonShow': 'Show',
  /** Visible button label to hide the API key. */
  'ai.settings.apiKey.buttonHide': 'Hide',
  /** Privacy note under the API key input. */
  'ai.settings.apiKey.privacy': 'Stored in this browser only — sent directly to OpenRouter.',
  /** Field label and input label: Ollama base URL. */
  'ai.settings.ollama.baseUrlLabel': 'Ollama Base URL',
  /** Toggle label: CPU only. */
  'ai.settings.ollama.cpuOnly': 'CPU only',
  /** Toggle description: CPU only. */
  'ai.settings.ollama.cpuOnlyDescription': 'Disable GPU acceleration',
  /** Toggle label: CPU only in the main settings panel. */
  'ai.settings.ollama.cpuOnlyLabel': 'CPU only',
  /** Toggle label: augment with local knowledge. */
  'ai.settings.augment.label': 'Augment with local knowledge',
  /** Toggle description: augment with local knowledge. */
  'ai.settings.augment.description': 'BM25 retrieval over your entities',
  /** Toggle label: allow web research. */
  'ai.settings.webResearch.label': 'Allow web research',
  /** Toggle description: allow web research. */
  'ai.settings.webResearch.description': 'Fetch URLs via Jina Reader',
  /** Status row label. */
  'ai.settings.status.title': 'Status',
  /** Status row value while loading. */
  'ai.settings.status.thinking': 'Thinking…',
  /** Status row value when ready. */
  'ai.settings.status.ready': 'Ready',
  /** Status row label: active engine. */
  'ai.settings.status.activeEngine': 'Active engine',
  /** Accessible label for the per-reply attribution detail region. */
  'ai.chat.replyMeta.ariaLabel': 'Reply target detail',
  /** Visible label prefix for the requested target on a reply. */
  'ai.chat.replyMeta.requestedTarget': 'Requested',
  /** Label indicating the requested target is a router (not a concrete model). */
  'ai.chat.replyMeta.router': 'Router',
  /** Label indicating the requested target is a concrete model. */
  'ai.chat.replyMeta.model': 'Model',
  /** Label indicating the reply was produced locally on this device. */
  'ai.chat.replyMeta.localContext': 'Local',
  /** Label indicating the reply was produced by a remote provider. */
  'ai.chat.replyMeta.remoteContext': 'Remote',
  /** Label for the actually-served model when the provider explicitly reports it. */
  'ai.chat.replyMeta.servingModel': 'Served by',
  /** Label for the provider request ID (#1463). */
  'ai.chat.replyMeta.requestId': 'Request',
  /** Label for token usage when the provider reports it (#1463). */
  'ai.chat.replyMeta.usage': 'Tokens',
  /** Label for prompt (input) token count within the usage detail (#1463). */
  'ai.chat.replyMeta.usageIn': (count: string) => `in ${count}`,
  /** Label for completion (output) token count within the usage detail (#1463). */
  'ai.chat.replyMeta.usageOut': (count: string) => `out ${count}`,
  /** Label for total token count within the usage detail (#1463). */
  'ai.chat.replyMeta.usageTotal': (count: string) => `total ${count}`,
  /** Label for the stream completion reason (#1463). */
  'ai.chat.replyMeta.finishReason': 'Finish',

  /** Retrieval evidence and citation drawer (#1447). */
  'ai.chat.evidence.summary': 'Retrieval evidence',
  /** Summary line when local augmentation was off for the turn. */
  'ai.chat.evidence.off': 'No local context sent',
  'ai.chat.evidence.offHint':
    'This answer was generated without retrieving anything from your library.',
  /** Summary line when retrieval ran but matched nothing. */
  'ai.chat.evidence.none': 'No matching sources',
  'ai.chat.evidence.noneHint': 'Local retrieval ran for this question but found nothing to send.',
  /** Retrieved/cited counts. */
  'ai.chat.evidence.counts': (retrieved: string, cited: string) =>
    `${retrieved} retrieved · ${cited} cited`,
  'ai.chat.evidence.omitted': (count: string) => `${count} not sent (budget)`,
  'ai.chat.evidence.unresolvedCount': (count: string) => `${count} unresolved`,
  /** Served-ranking explanation. */
  'ai.chat.evidence.mode.lexical': 'Lexical (BM25)',
  'ai.chat.evidence.mode.hybrid': 'Hybrid (BM25 + semantic)',
  'ai.chat.evidence.fallback':
    'Semantic ranking was unavailable, so these sources come from lexical BM25 matching — not from an embedding ranking.',
  /** Per-source facts. */
  'ai.chat.evidence.source.rank': (rank: string) => `Rank ${rank}`,
  'ai.chat.evidence.source.score': (score: string) => `Score ${score}`,
  'ai.chat.evidence.source.inPrompt': 'In prompt',
  'ai.chat.evidence.source.omitted': 'Not sent (budget)',
  'ai.chat.evidence.source.cited': 'Cited by model',
  'ai.chat.evidence.source.uncited': 'Not cited',
  'ai.chat.evidence.source.kindEntity': 'Entity',
  'ai.chat.evidence.source.kindClaim': 'Claim',
  'ai.chat.evidence.source.navigate': (name: string) => `Open source: ${name}`,
  'ai.chat.evidence.source.uri': 'Canonical source URL',
  'ai.chat.evidence.excerpt': 'Retrieved excerpt',
  'ai.chat.evidence.excerptTruncated': 'Retrieved excerpt (truncated)',
  /** Cited / uncited / unresolved list headings. */
  'ai.chat.evidence.citedHeading': 'Cited by the model',
  'ai.chat.evidence.uncitedHeading': 'Retrieved but not cited',
  'ai.chat.evidence.unresolvedHeading': 'Unresolved citations',
  'ai.chat.evidence.unresolvedHint':
    'These tokens are not in this turn’s retrieved sources, so they are flagged instead of linked. A citation proves where an excerpt came from, not that the sentence is true.',
  'ai.chat.evidence.researchHeading': 'Web sources consulted',
  'ai.chat.evidence.researchFailed': (reason: string) => `Fetch failed: ${reason}`,
  /** Inline citation markers. */
  'ai.chat.evidence.citation.navigate': (name: string) =>
    `Citation ${name}. Open the retrieved source.`,
  'ai.chat.evidence.citation.unsupported': 'Unsupported citation',
  'ai.chat.evidence.citation.malformed': 'Malformed citation',
  'ai.chat.evidence.citation.notRetrieved': 'Not retrieved this turn',
  'ai.chat.evidence.citation.unsent': 'Retrieved but not sent to the model',
  'ai.chat.evidence.citation.stale': 'Source was deleted',
  'ai.chat.evidence.citation.ambiguous': 'Ambiguous source id',

  /** AI session switcher (#1446). */
  'ai.sessions.switchLabel': 'Switch session',
  'ai.sessions.ephemeral': 'New conversation (not saved)',
  'ai.sessions.new': 'New session',
  'ai.sessions.delete': 'Delete session',
  'ai.sessions.error': (operation: string) => `Failed to ${operation}. Please try again.`,

  /** AI session export (#1446 PR 3) — opt-in, explicit user action only. */
  'ai.sessions.export': 'Export session',
  'ai.sessions.exportFormat': 'Export format',
  'ai.sessions.exportFormatJson': 'JSON',
  'ai.sessions.exportFormatMarkdown': 'Markdown',
  'ai.sessions.exported': (format: string) => `Session exported as ${format}.`,
  'ai.sessions.exportError': 'Could not export this session. Please try again.',

  /** Shown when at-rest encryption is on but the workspace is locked (#1446 PR 3). */
  'ai.sessions.locked': 'Workspace locked — unlock to read saved sessions.',
  'ai.sessions.lockedError': 'This workspace is locked. Unlock it to read saved sessions.',
} as const

export const translate = makeT(messages)
