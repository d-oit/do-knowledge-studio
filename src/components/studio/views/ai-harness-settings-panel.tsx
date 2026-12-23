'use client'

import { useEffect, useState } from 'react'
import {
  Database,
  Key,
  Cpu,
  Plug,
  Check,
  BookOpen,
  Zap,
  RefreshCw,
  Globe,
} from 'lucide-react'
import { type AIProvider } from '@/lib/studio/ai-settings'
import {
  OPENROUTER_ROUTERS,
  OPENROUTER_MODELS,
} from '@/lib/ai'
import { DEFAULT_MODEL, DEFAULT_OLLAMA_BASE_URL } from '@/lib/ai/types'
import { DEFAULT_LOCAL_MODELS, LOCAL_PROVIDER_ID, isChromeAIAvailable, validateOllamaUrl } from '@/lib/ai'
import { translate as tAi } from '@/lib/i18n/messages/ai'
import { Field, PROVIDERS } from './ai-harness-settings'
import { SwitchToggle } from '../ui/shared-primitives'

interface SettingsPanelProps {
  settings: {
    provider: AIProvider
    model: string
    apiKey: string
    showKey: boolean
    augment: boolean
    ollamaCpuOnly: boolean
    ollamaBaseUrl: string
    allowWebResearch: boolean
    customModel: string
    ollamaModels: string[]
    localDevice: 'wasm' | 'webgpu'
  }
  actions: {
    setProvider: (p: AIProvider) => void
    setModel: (m: string) => void
    setApiKey: (k: string) => void
    setShowKey: (v: boolean) => void
    setAugment: (v: boolean) => void
    setOllamaCpuOnly: (v: boolean) => void
    setOllamaBaseUrl: (u: string) => void
    setAllowWebResearch: (v: boolean) => void
    setCustomModel: (m: string) => void
    handleRefreshOllamaModels: () => void | Promise<void>
    setLocalDevice: (d: 'wasm' | 'webgpu') => void
  }
  status: {
    entityCount: number
    effectiveModel: string
    selectedEngineTarget: { slug: string; display_name: string; description?: string } | null
    isLoading: boolean
  }
}

/**
 * Base URL input for a self-hosted provider.
 *
 * The harness autosaves every settings change, and `StoredSettingsSchema`
 * rejects a base URL that does not parse. Typing character by character would
 * therefore fire a failing save on most keystrokes: the schema rejected each
 * partial host, the stored record kept the last good value, and the field
 * looked editable while silently discarding the edit. Committing on blur
 * means a half-typed host never leaves the input.
 *
 * The id is passed explicitly because `Field` only injects an id into native
 * inputs, not into components; without it the rendered <label for> would point
 * at nothing. A rejected value leaves storage untouched and is reported via
 * `aria-invalid` plus a described-by message, not a toast.
 */
const BaseUrlInput = ({
  id,
  value,
  validate,
  onCommit,
  placeholder,
  label,
  errorText,
}: {
  id: string
  value: string
  validate: (url: string) => string
  onCommit: (url: string) => void
  placeholder: string
  label: string
  errorText: string
}) => {
  const [draft, setDraft] = useState(value)
  const [invalid, setInvalid] = useState(false)
  // True once the user types, so an async hydration landing mid-edit adopts the
  // value only when the field is untouched. The panel is mounted before
  // `loadAISettings()` resolves, and its completion replaces the prop; without
  // this a URL typed in that window would be silently discarded.
  const [dirty, setDirty] = useState(false)
  const errorId = `${id}-error`

  useEffect(() => {
    if (dirty) return
    setDraft(value)
    setInvalid(false)
  }, [value, dirty])

  const commit = () => {
    try {
      // The validator normalizes (strips trailing slashes); commit what it
      // returns so the stored record is the canonical URL, not the raw draft.
      onCommit(validate(draft))
      // The committed value is now the stored one, so a later external change
      // may safely re-seed the draft.
      setDirty(false)
      setInvalid(false)
    } catch {
      setInvalid(true)
    }
  }

  return (
    <div>
      <input
        id={id}
        type="text"
        value={draft}
        onChange={(e) => { setDirty(true); setDraft(e.target.value) }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit() }
        }}
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        className="w-full rounded-md border border-border bg-background px-3 py-2 text-label-lg font-mono text-ink-soft placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30 aria-invalid:border-destructive"
      />
      {invalid && (
        <p id={errorId} role="alert" className="mt-1.5 text-caption text-destructive">
          {errorText}
        </p>
      )}
    </div>
  )
}

/**
 * Default model slug per provider; exhaustive-switch lookup (no dynamic
 * indexing) — mirrors the object-injection pattern used in `entity-types`.
 */
const getDefaultModelForProvider = (provider: AIProvider): string => {
  switch (provider) {
    case 'openrouter':
      return DEFAULT_MODEL.openrouter
    case 'ollama':
      return DEFAULT_MODEL.ollama
    case 'local':
      return DEFAULT_MODEL.local
    case 'chrome-ai':
      return DEFAULT_MODEL['chrome-ai']
  }
}

/** Engine options rendered for the current provider. */
const EngineOptions = ({
  provider,
  ollamaModels,
}: {
  provider: AIProvider
  ollamaModels: string[]
}) => {
  if (provider === 'ollama') {
    return ollamaModels.map((m) => (
      <option key={m} value={m}>
        {m}
      </option>
    ))
  }
  if (provider === LOCAL_PROVIDER_ID) {
    return DEFAULT_LOCAL_MODELS.map((m) => (
      <option key={m.id} value={m.id}>
        {m.displayName}
      </option>
    ))
  }
  if (provider === 'chrome-ai') {
    return <option value="gemini-nano">{tAi('ai.settings.engine.option.geminiNano')}</option>
  }
  return (
    <>
      <optgroup label={tAi('ai.settings.engine.group.routers')}>
        {OPENROUTER_ROUTERS.map((r) => (
          <option key={r.slug} value={r.slug}>
            {r.display_name}
          </option>
        ))}
      </optgroup>
      <optgroup label={tAi('ai.settings.engine.group.models')}>
        {OPENROUTER_MODELS.map((m) => (
          <option key={m.slug} value={m.slug}>
            {m.display_name}
          </option>
        ))}
      </optgroup>
    </>
  )
}

/** Full model/engine select with inline refresh for Ollama. */
const EngineSelect = ({
  provider,
  model,
  setModel,
  setCustomModel,
  ollamaModels,
  handleRefreshOllamaModels,
}: {
  provider: AIProvider
  model: string
  setModel: (m: string) => void
  setCustomModel: (m: string) => void
  ollamaModels: string[]
  handleRefreshOllamaModels: () => void | Promise<void>
}) => (
  <div className="flex gap-1.5">
    <select
      value={model}
      onChange={(e) => { setModel(e.target.value); setCustomModel('') }}
      className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-label-lg font-medium text-ink-soft focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
    >
      <EngineOptions provider={provider} ollamaModels={ollamaModels} />
    </select>
    {provider === 'ollama' && (
      <button
        onClick={() => { void handleRefreshOllamaModels() }}
        className="flex size-touch shrink-0 items-center justify-center rounded-md border border-border bg-background text-ink-faint transition-colors hover:border-saffron/40 hover:text-saffron focus-ring"
        aria-label={tAi('ai.settings.engine.refreshOllama')}
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    )}
  </div>
)

/** Settings panel for AI provider configuration, model selection, and augmentation options. */
export const AiHarnessSettingsPanel = ({ settings, actions, status }: SettingsPanelProps) => {
  const {
    provider, model, apiKey, showKey, augment, ollamaCpuOnly, ollamaBaseUrl,
    allowWebResearch, customModel, ollamaModels, localDevice,
  } = settings
  const {
    setProvider, setModel, setApiKey, setShowKey, setAugment, setOllamaCpuOnly,
    setOllamaBaseUrl, setAllowWebResearch, setCustomModel,
    handleRefreshOllamaModels, setLocalDevice,
  } = actions
  const { entityCount, effectiveModel, selectedEngineTarget, isLoading } = status
  // Capability gate for the Prompt API: the option stays visible but disabled
  // where Gemini Nano cannot run, so Firefox/Safari users cannot select a
  // provider that would fail every turn (Issue #1215).
  const [chromeAiReady, setChromeAiReady] = useState(false)
  useEffect(() => {
    let cancelled = false
    void isChromeAIAvailable().then((ready) => {
      if (!cancelled) setChromeAiReady(ready)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <aside>
      <div className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-4 font-serif text-body-lg font-semibold text-ink">{tAi('ai.settings.panel.title')}</h2>

        <div className="space-y-3">
          <Field label={tAi('ai.settings.field.connectDatabase')} icon={Database}>
            <div className="flex w-full items-center rounded-md border border-border bg-background px-3 py-2 text-label-lg font-medium text-ink-soft">
              <span className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                {tAi('ai.settings.field.connected', String(entityCount))}
              </span>
            </div>
          </Field>

          <Field label={tAi('ai.settings.field.provider')} icon={Plug}>
            <select
              value={provider}
              onChange={(e) => {
                const val = e.target.value
                if (!PROVIDERS.some((pr) => pr.id === val)) return
                setProvider(val as AIProvider)
                setModel(getDefaultModelForProvider(val as AIProvider))
                setCustomModel('')
              }}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-label-lg font-medium text-ink-soft focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
            >
              {PROVIDERS.map((p) => {
                const unavailable = p.id === 'chrome-ai' && !chromeAiReady
                return (
                  <option key={p.id} value={p.id} disabled={unavailable}>
                    {unavailable ? tAi('ai.settings.field.unavailable', p.label) : p.label}
                  </option>
                )
              })}
            </select>
          </Field>

          <Field label={tAi('ai.settings.field.engine')} icon={Cpu}>
            <EngineSelect
              provider={provider}
              model={model}
              setModel={setModel}
              setCustomModel={setCustomModel}
              ollamaModels={ollamaModels}
              handleRefreshOllamaModels={handleRefreshOllamaModels}
            />
            <input
              type="text"
              value={customModel}
              onChange={(e) => { setCustomModel(e.target.value) }}
              placeholder={tAi('ai.settings.engine.customPlaceholder')}
              aria-label={tAi('ai.settings.engine.customAria')}
              className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-label-lg font-mono text-ink-soft placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
            />
            {selectedEngineTarget?.description && (
              <div className="mt-2 rounded border border-border bg-muted/30 p-2 text-label leading-relaxed text-ink-mute">
                <strong className="text-ink-soft">{selectedEngineTarget.display_name}: </strong>
                {selectedEngineTarget.description}
              </div>
            )}
            {provider === LOCAL_PROVIDER_ID && (
              <div className="mt-2 rounded border border-border bg-muted/30 p-2 text-label leading-relaxed text-ink-mute">
                {tAi('ai.settings.local.downloadHint')}
              </div>
            )}
          </Field>

          {provider === LOCAL_PROVIDER_ID && (
            <Field label={tAi('ai.settings.local.device.label')} icon={Cpu}>
              <select
                value={localDevice}
                onChange={(e) => {
                  const val = e.target.value
                  if (val !== 'wasm' && val !== 'webgpu') return
                  setLocalDevice(val)
                }}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-label-lg font-medium text-ink-soft focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
              >
                <option value="wasm">{tAi('ai.settings.local.device.cpu')}</option>
                <option value="webgpu">{tAi('ai.settings.local.device.gpu')}</option>
              </select>
              <p className="mt-1.5 text-caption text-ink-faint">
                {tAi('ai.settings.local.device.description')}
              </p>
            </Field>
          )}

          {PROVIDERS.find((p) => p.id === provider)?.requiresKey && (
            <Field label={tAi('ai.settings.apiKey.label')} icon={Key}>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => { setApiKey(e.target.value) }}
                  placeholder="sk-or-…"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 pr-16 text-label-lg font-mono text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
                />
                <button
                  onClick={() => { setShowKey(!showKey) }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-touch min-w-touch flex items-center justify-center text-caption font-medium text-ink-faint hover:text-ink focus-ring"
                  aria-label={showKey ? tAi('ai.settings.apiKey.hide') : tAi('ai.settings.apiKey.show')}
                >
                  {showKey ? tAi('ai.settings.apiKey.buttonHide') : tAi('ai.settings.apiKey.buttonShow')}
                </button>
              </div>
              <p className="mt-1.5 text-caption text-ink-faint">
                {tAi('ai.settings.apiKey.privacy')}
              </p>
            </Field>
          )}

          {provider === 'ollama' && (
            <>
              <Field label={tAi('ai.settings.ollama.baseUrlLabel')} icon={Globe}>
                <BaseUrlInput
                  id="field-ollama-base-url"
                  value={ollamaBaseUrl}
                  validate={validateOllamaUrl}
                  onCommit={setOllamaBaseUrl}
                  placeholder={DEFAULT_OLLAMA_BASE_URL}
                  label={tAi('ai.settings.ollama.baseUrlLabel')}
                  errorText={tAi('ai.settings.ollama.baseUrl.invalid')}
                />
              </Field>

              <SwitchToggle
                label={tAi('ai.settings.ollama.cpuOnly')}
                description={tAi('ai.settings.ollama.cpuOnlyDescription')}
                icon={Cpu}
                checked={ollamaCpuOnly}
                onToggle={() => { setOllamaCpuOnly(!ollamaCpuOnly) }}
              />
            </>
          )}

          <SwitchToggle
            label={tAi('ai.settings.augment.label')}
            description={tAi('ai.settings.augment.description')}
            icon={BookOpen}
            checked={augment}
            onToggle={() => { setAugment(!augment) }}
          />

          <SwitchToggle
            label={tAi('ai.settings.webResearch.label')}
            description={tAi('ai.settings.webResearch.description')}
            icon={Globe}
            checked={allowWebResearch}
            onToggle={() => { setAllowWebResearch(!allowWebResearch) }}
          />
        </div>
      </div>

      <div className="mt-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center justify-between text-label">
          <span className="flex items-center gap-1.5 text-ink-mute">
            <Zap className="h-3 w-3 text-saffron" />
            {tAi('ai.settings.status.title')}
          </span>
          <span className="font-mono text-ink">{isLoading ? tAi('ai.settings.status.thinking') : tAi('ai.settings.status.ready')}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-label">
          <span className="flex items-center gap-1.5 text-ink-mute">
            <Cpu className="h-3 w-3 text-ink-faint" />
            {tAi('ai.settings.status.activeEngine')}
          </span>
          <span className="font-mono text-ink-soft">{effectiveModel}</span>
        </div>
      </div>
    </aside>
  )
}
