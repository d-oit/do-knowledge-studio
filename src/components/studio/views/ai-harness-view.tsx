'use client'

import { useStudioStore } from '@/lib/studio/store'
import { FlaskConical, Settings } from 'lucide-react'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { cn } from '@/lib/utils'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { loadAISettings, type AIProvider } from '@/lib/studio/ai-settings'
import { useDebouncedSettingsSave } from './use-debounced-settings-save'
import { useReducedMotion } from '@/lib/studio/use-reduced-motion'
import { fetchOllamaModels, OPENROUTER_DEFAULT_TARGETS } from '@/lib/ai'
import type { RetrievedSource } from '@/lib/ai'
import { OLLAMA_DEFAULT_MODELS, DEFAULT_OLLAMA_BASE_URL, DEFAULT_MODEL } from '@/lib/ai/types'
import { LOCAL_DEFAULT_DEVICE } from '@/lib/ai'
import { AiHarnessSettingsPanel } from './ai-harness-settings-panel'
import { AiHarnessChatPanel } from './ai-harness-chat'
import { AiSessionSwitcher } from './ai-session-switcher'
import { AiHarnessProviderSetup } from './ai-harness-provider-setup'
import { PROVIDERS } from './ai-harness-settings'
import { useAiHarnessChat } from './use-ai-harness-chat'
import { useAiSessionDraft } from './use-ai-session-draft'
import { buildContextSuggestions } from './ai-harness-suggestions'
import { ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import { translate as settingsT } from '@/lib/i18n/messages/settings'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for AI-harness view logs. */
const log = logger.child({ area: 'ai' })

/** Accessible label for the AI Harness page heading. */
const AI_HARNESS_TITLE = 'AI Harness'
/** Short description displayed below the AI Harness heading. */
const AI_HARNESS_DESCRIPTION = 'Connect a language model and augment its answers with your local knowledge base.'
/** Badge label indicating experimental lab feature. */
const LAB_LABEL = 'Lab'
/** Button label to reveal the settings panel. */
const SHOW_SETTINGS_LABEL = 'Show settings'
/** Button label to hide the settings panel. */
const HIDE_SETTINGS_LABEL = 'Hide settings'

/** Manages AI harness view state including provider settings, model selection, and chat. */
const useAIHarnessViewState = () => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const semanticSearchEnabled = useStudioStore((s) => s.semanticSearchEnabled)
  const selectedEntityId = useStudioStore((s) => s.selectedEntityId)
  const activeAiSessionId = useStudioStore((s) => s.activeAiSessionId)
  const startEdit = useStudioStore((s) => s.startEdit)
  const reducedMotion = useReducedMotion()
  const [provider, setProvider] = useState<AIProvider>('openrouter')
  const [model, setModel] = useState(DEFAULT_MODEL.openrouter)
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [augment, setAugment] = useState(true)
  const [ollamaCpuOnly, setOllamaCpuOnly] = useState(true)
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(DEFAULT_OLLAMA_BASE_URL)
  const [localDevice, setLocalDevice] = useState<'wasm' | 'webgpu'>(LOCAL_DEFAULT_DEVICE)
  const [allowWebResearch, setAllowWebResearch] = useState(false)
  const [customModel, setCustomModel] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [ollamaModels, setOllamaModels] = useState<string[]>(OLLAMA_DEFAULT_MODELS)

  // Citation navigation target: a resolved citation opens the record it was
  // retrieved from (`startEdit` sets both the edited entity and the editor
  // view), and `availableEntityIds` lets a deleted source be flagged as stale
  // instead of linking nowhere (#1447). A claim resolves to its owning entity:
  // the app has no claim-level anchor, so the editor's claims panel is the
  // destination and the claim excerpt stays in the evidence drawer.
  const availableEntityIds = useMemo(() => new Set(entities.map((entity) => entity.id)), [entities])
  const handleNavigateSource = useCallback((source: RetrievedSource) => {
    startEdit(source.entityId)
  }, [startEdit])

  const activeProvider = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0]
  const needsProviderSetup = activeProvider.requiresKey && !apiKey
  const suggestions = buildContextSuggestions(entities, claims, selectedEntityId)

  // The custom engine slug must reach the send pipeline, not just the
  // display: computed here so useAiHarnessChat requests what the UI shows.
  const effectiveModel = customModel.trim() || model

  const {
    messages,
    setMessages,
    input,
    setInput,
    isLoading,
    completedTurns,
    failedTurns,
    cooldownMs,
    handleSend,
    stop,
  } = useAiHarnessChat({
    provider,
    model: effectiveModel,
    apiKey,
    augment,
    allowWebResearch,
    ollamaCpuOnly,
    ollamaBaseUrl,
    localDevice,
    entities,
    claims,
    semanticSearchEnabled,
    requiresKey: activeProvider.requiresKey,
    activeSessionId: activeAiSessionId,
  })

  // Persist the composer draft per active session, restoring it on switch and
  // clearing it on send (#1446 PR 3). Wired here so the chat hook stays focused
  // on the send/stream pipeline.
  useAiSessionDraft({ sessionId: activeAiSessionId, input, setInput })

  useEffect(() => {
    loadAISettings().then((saved) => {
      setProvider(saved.provider)
      setModel(saved.model)
      setApiKey(saved.apiKey)
      setAugment(saved.augmentWithLocal)
      setOllamaCpuOnly(saved.ollamaCpuOnly)
      setAllowWebResearch(saved.allowWebResearch)
      setOllamaBaseUrl(saved.ollamaBaseUrl)
      setLocalDevice(saved.localDevice)
      setSettingsLoaded(true)
    })
  }, [])

  const handleSettingsSaveError = useCallback((err: unknown) => {
    log.error('Failed to save AI settings', { error: err })
    toast.error(settingsT('settings.save.failed'))
  }, [])

  useDebouncedSettingsSave(
    {
      provider,
      model,
      apiKey,
      augmentWithLocal: augment,
      ollamaCpuOnly,
      allowWebResearch,
      ollamaBaseUrl,
      localDevice,
    },
    settingsLoaded,
    handleSettingsSaveError,
  )

  const handleRefreshOllamaModels = useCallback(async () => {
    try {
      const models = await fetchOllamaModels(ollamaBaseUrl)
      setOllamaModels(models.length > 0 ? models : OLLAMA_DEFAULT_MODELS)
      toast.success(aiT('ai.harness.models.found', String(models.length)))
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      toast.error(aiT('ai.harness.models.fetchFailed', msg))
    }
  }, [ollamaBaseUrl])

  const selectedEngineTarget = provider === 'openrouter'
    ? OPENROUTER_DEFAULT_TARGETS.find((t) => t.slug === effectiveModel) ?? null
    : null

  return {
    entityCount: entities.length,
    reducedMotion,
    provider,
    setProvider,
    model,
    setModel,
    apiKey,
    setApiKey,
    showKey,
    setShowKey,
    augment,
    setAugment,
    ollamaCpuOnly,
    setOllamaCpuOnly,
    ollamaBaseUrl,
    setOllamaBaseUrl,
    localDevice,
    setLocalDevice,
    allowWebResearch,
    setAllowWebResearch,
    customModel,
    setCustomModel,
    showSettings,
    setShowSettings,
    ollamaModels,
    handleRefreshOllamaModels,
    needsProviderSetup,
    suggestions,
    messages,
    setMessages,
    input,
    setInput,
    isLoading,
    completedTurns,
    failedTurns,
    cooldownMs,
    handleSend,
    stop,
    effectiveModel,
    selectedEngineTarget,
    availableEntityIds,
    handleNavigateSource,
  }
}

/** Header bar with title, description, and settings toggle button. */
const AIHarnessHeader = ({
  showSettings,
  onToggleSettings,
  reducedMotion,
}: {
  showSettings: boolean
  onToggleSettings: () => void
  reducedMotion: boolean
}) => (
  <motion.div
    initial={reducedMotion ? false : { opacity: 0, y: 6 }}
    animate={reducedMotion ? undefined : { opacity: 1, y: 0 }}
  >
    <ViewHeader
      icon={FlaskConical}
      title={AI_HARNESS_TITLE}
      subtitle={AI_HARNESS_DESCRIPTION}
      badge={
        <span className="rounded-full border border-dashed border-saffron/50 px-2 py-0 text-badge font-semibold uppercase tracking-wide text-saffron-deep">
          {LAB_LABEL}
        </span>
      }
      action={
        <button
          onClick={onToggleSettings}
          className={cn(
            'flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-label-lg font-medium transition-colors hover:border-saffron/40 focus-ring min-h-touch',
            showSettings && 'border-saffron/40 text-saffron-deep',
          )}
        >
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          {showSettings ? HIDE_SETTINGS_LABEL : SHOW_SETTINGS_LABEL}
        </button>
      }
    />
  </motion.div>
)

/** Main AI harness view with settings panel and chat interface. */
export const AIHarnessView = () => {
  const {
    reducedMotion,
    provider,
    setProvider,
    model,
    setModel,
    apiKey,
    setApiKey,
    showKey,
    setShowKey,
    augment,
    setAugment,
    ollamaCpuOnly,
    setOllamaCpuOnly,
    ollamaBaseUrl,
    setOllamaBaseUrl,
    localDevice,
    setLocalDevice,
    allowWebResearch,
    setAllowWebResearch,
    customModel,
    setCustomModel,
    showSettings,
    setShowSettings,
    ollamaModels,
    handleRefreshOllamaModels,
    entityCount,
    needsProviderSetup,
    suggestions,
    messages,
    setMessages,
    input,
    setInput,
    isLoading,
    completedTurns,
    failedTurns,
    cooldownMs,
    handleSend,
    stop,
    effectiveModel,
    selectedEngineTarget,
    availableEntityIds,
    handleNavigateSource,
  } = useAIHarnessViewState()

  return (
    <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-5xl')}>
      <AIHarnessHeader
        showSettings={showSettings}
        onToggleSettings={() => { setShowSettings(!showSettings) }}
        reducedMotion={reducedMotion}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {showSettings && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, x: -8 }}
            animate={reducedMotion ? undefined : { opacity: 1, x: 0 }}
            className="lg:col-span-2"
          >
            <AiHarnessSettingsPanel
              settings={{
                provider, model, apiKey, showKey, augment, ollamaCpuOnly,
                ollamaBaseUrl, allowWebResearch, customModel, ollamaModels, localDevice,
              }}
              actions={{
                setProvider, setModel, setApiKey, setShowKey, setAugment,
                setOllamaCpuOnly, setOllamaBaseUrl, setAllowWebResearch,
                setCustomModel, handleRefreshOllamaModels, setLocalDevice,
              }}
              status={{ entityCount, effectiveModel, selectedEngineTarget, isLoading }}
            />
          </motion.div>
        )}

        <div className={cn('flex flex-col', showSettings ? 'lg:col-span-3' : 'lg:col-span-5')}>
          {needsProviderSetup && messages.length === 1 && !isLoading && (
            <AiHarnessProviderSetup onOpenSettings={() => { setShowSettings(true) }} />
          )}
          <AiSessionSwitcher
            messages={messages}
            isLoading={isLoading}
            onLoadMessages={(loaded) => {
              // Abort any in-flight turn from the previous session BEFORE loading
              // the new transcript, so a stale stream cannot leak across sessions
              // (#1446 PR 3). This runs synchronously in the switch handler, ahead
              // of any provider delta; the hook's session guard is defense-in-depth.
              stop()
              setMessages(loaded)
            }}
          />
          <AiHarnessChatPanel
            messages={messages}
            isLoading={isLoading}
            completedTurns={completedTurns}
            failedTurns={failedTurns}
            input={input}
            setInput={setInput}
            handleSend={handleSend}
            onStop={stop}
            reducedMotion={reducedMotion}
            augment={augment}
            effectiveModel={effectiveModel}
            cooldownMs={cooldownMs}
            suggestions={suggestions}
            availableEntityIds={availableEntityIds}
            onNavigateSource={handleNavigateSource}
          />
        </div>
      </div>
    </div>
  )
}
