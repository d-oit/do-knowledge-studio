import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import * as React from 'react'
import type { ReactNode } from 'react'

const aiSettingsSentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/ai')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'ai.settings.panel.title': 'CATALOG PROVIDER',
    'ai.settings.field.connectDatabase': 'CATALOG CONNECT DB',
    'ai.settings.field.connected': (n: string) => `CATALOG CONNECTED ${n}`,
    'ai.settings.field.provider': 'CATALOG PROVIDER FIELD',
    'ai.settings.field.engine': 'CATALOG ENGINE',
    'ai.settings.field.unavailable': (label: string) => `CATALOG ${label} UNAVAILABLE`,
    'ai.settings.engine.customPlaceholder': 'CATALOG CUSTOM PLACEHOLDER',
    'ai.settings.engine.customAria': 'CATALOG CUSTOM ARIA',
    'ai.settings.engine.refreshOllama': 'CATALOG REFRESH OLLAMA',
    'ai.settings.engine.option.geminiNano': 'CATALOG GEMINI NANO',
    'ai.settings.engine.group.routers': 'CATALOG ROUTERS',
    'ai.settings.engine.group.models': 'CATALOG MODELS',
    'ai.settings.apiKey.label': 'CATALOG API KEY',
    'ai.settings.apiKey.show': 'CATALOG SHOW KEY',
    'ai.settings.apiKey.hide': 'CATALOG HIDE KEY',
    'ai.settings.apiKey.buttonShow': 'CATALOG SHOW',
    'ai.settings.apiKey.buttonHide': 'CATALOG HIDE',
    'ai.settings.apiKey.privacy': 'CATALOG API KEY PRIVACY',
    'ai.settings.ollama.baseUrlLabel': 'CATALOG OLLAMA URL',
    'ai.settings.ollama.cpuOnly': 'CATALOG CPU ONLY',
    'ai.settings.ollama.cpuOnlyDescription': 'CATALOG CPU ONLY DESCRIPTION',
    'ai.settings.ollama.cpuOnlyLabel': 'CATALOG CPU ONLY LABEL',
    'ai.settings.augment.label': 'CATALOG AUGMENT',
    'ai.settings.augment.description': 'CATALOG AUGMENT DESCRIPTION',
    'ai.settings.webResearch.label': 'CATALOG WEB RESEARCH',
    'ai.settings.webResearch.description': 'CATALOG WEB RESEARCH DESCRIPTION',
    'ai.settings.status.title': 'CATALOG STATUS',
    'ai.settings.status.thinking': 'CATALOG THINKING',
    'ai.settings.status.ready': 'CATALOG READY',
    'ai.settings.status.activeEngine': 'CATALOG ACTIVE ENGINE',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = aiSettingsSentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    Database: Icon,
    Key: Icon,
    Cpu: Icon,
    Plug: Icon,
    Check: Icon,
    BookOpen: Icon,
    Zap: Icon,
    RefreshCw: Icon,
    Globe: Icon,
  }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/ai', () => ({
  OPENROUTER_ROUTERS: [{ slug: 'openrouter/auto', display_name: 'Auto Router' }],
  OPENROUTER_MODELS: [{ slug: 'openai/gpt-4o-mini', display_name: 'GPT-4o Mini' }],
  DEFAULT_LOCAL_MODELS: [{ id: 'onnx-community/Qwen2.5-0.5B-Instruct', displayName: 'Qwen2.5 0.5B Instruct', dtype: 'q4' }],
  LOCAL_PROVIDER_ID: 'local',
  isChromeAIAvailable: () => Promise.resolve(false),
  // The real guard, not a no-op: a stub that accepted any host would let these
  // tests pass while the shipped code rejected the value.
  validateOllamaUrl: (u: string) => {
    const parsed = new URL(u)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Ollama base URL must use http or https protocol')
    }
    if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) && !parsed.hostname.endsWith('.local')) {
      throw new Error('Ollama base URL must point to localhost or a .local hostname')
    }
    return u.replace(/\/+$/, '')
  },
}))

vi.mock('@/lib/ai/types', () => ({
  DEFAULT_MODEL: { openrouter: 'openrouter/free', ollama: 'llama3', local: 'onnx-community/Qwen2.5-0.5B-Instruct', 'chrome-ai': 'gemini-nano' },
  DEFAULT_OLLAMA_BASE_URL: 'http://localhost:11434',
}))

vi.mock('./ai-harness-settings', () => ({
  PROVIDERS: [
    { id: 'openrouter', label: 'OpenRouter', requiresKey: true },
    { id: 'ollama', label: 'Ollama (local)', requiresKey: false },
    { id: 'local', label: 'Local (in-browser)', requiresKey: false },
  ],
  // Mirrors the real Field: a <label htmlFor> plus recursive id injection that
  // targets native input/select/textarea elements and skips components. The
  // recursion matches production (which also walks the whole tree); what
  // matters here is that components are skipped, so the label-association
  // test cannot pass with the explicit id removed from BaseUrlInput.
  Field: ({ label, children }: { label: string; children?: ReactNode }) => {
    const fieldId = `field-${label.toLowerCase().replace(/\s+/g, '-')}`
    const injectId = (child: React.ReactNode): React.ReactNode => {
      if (!React.isValidElement(child)) return child
      const el = child as React.ReactElement<{ id?: string; children?: ReactNode }>
      if (typeof el.type === 'string' && ['input', 'select', 'textarea'].includes(el.type)) {
        return React.cloneElement(el, { id: fieldId })
      }
      return React.cloneElement(el, { children: React.Children.map(el.props.children, injectId) })
    }
    return (
      <div data-testid="field">
        <label htmlFor={fieldId}>{label}</label>
        {React.Children.map(children, injectId)}
      </div>
    )
  },
}))

vi.mock('../ui/shared-primitives', () => ({
  SwitchToggle: ({ label, description, checked, onToggle }: { label: string; description?: string; checked: boolean; onToggle: () => void }) => (
    <label data-testid="switch-toggle">
      {label}
      {description && <span>{description}</span>}
      <input type="checkbox" checked={checked} onChange={onToggle} data-testid={`toggle-${label}`} />
    </label>
  ),
}))

import { AiHarnessSettingsPanel as AiHarnessSettingsPanelComponent } from './ai-harness-settings-panel'

const defaultProps = {
  provider: 'openrouter' as import('@/lib/studio/ai-settings').AIProvider,
  setProvider: vi.fn(),
  model: 'openrouter/free',
  setModel: vi.fn(),
  apiKey: '',
  setApiKey: vi.fn(),
  showKey: false,
  setShowKey: vi.fn(),
  augment: true,
  setAugment: vi.fn(),
  ollamaCpuOnly: false,
  setOllamaCpuOnly: vi.fn(),
  ollamaBaseUrl: 'http://localhost:11434',
  setOllamaBaseUrl: vi.fn(),
  localDevice: 'wasm' as const,
  setLocalDevice: vi.fn(),
  allowWebResearch: false,
  setAllowWebResearch: vi.fn(),
  retainResearchExcerpts: false,
  setRetainResearchExcerpts: vi.fn(),
  customModel: '',
  setCustomModel: vi.fn(),
  ollamaModels: ['llama3', 'mistral'],
  handleRefreshOllamaModels: vi.fn(),
  entityCount: 42,
  effectiveModel: 'openrouter/free',
  selectedEngineTarget: null as { slug: string; display_name: string; description?: string } | null,
  isLoading: false,
}

const AiHarnessSettingsPanel = (overrides: Partial<typeof defaultProps>) => {
  const props = { ...defaultProps, ...overrides }
  return (
    <AiHarnessSettingsPanelComponent
      settings={{
        provider: props.provider,
        model: props.model,
        apiKey: props.apiKey,
        showKey: props.showKey,
        augment: props.augment,
        ollamaCpuOnly: props.ollamaCpuOnly,
        ollamaBaseUrl: props.ollamaBaseUrl,
        allowWebResearch: props.allowWebResearch,
        retainResearchExcerpts: props.retainResearchExcerpts,
        customModel: props.customModel,
        ollamaModels: props.ollamaModels,
        localDevice: props.localDevice,
      }}
      actions={{
        setProvider: props.setProvider,
        setModel: props.setModel,
        setApiKey: props.setApiKey,
        setShowKey: props.setShowKey,
        setAugment: props.setAugment,
        setOllamaCpuOnly: props.setOllamaCpuOnly,
        setOllamaBaseUrl: props.setOllamaBaseUrl,
        setAllowWebResearch: props.setAllowWebResearch,
        setRetainResearchExcerpts: props.setRetainResearchExcerpts,
        setCustomModel: props.setCustomModel,
        handleRefreshOllamaModels: props.handleRefreshOllamaModels,
        setLocalDevice: props.setLocalDevice,
      }}
      status={{
        entityCount: props.entityCount,
        effectiveModel: props.effectiveModel,
        selectedEngineTarget: props.selectedEngineTarget,
        isLoading: props.isLoading,
      }}
    />
  )
}

describe('AiHarnessSettingsPanel', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('renders the Provider heading', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByRole('heading', { name: 'Provider' })).toBeDefined()
  })

  it('renders connected database status with entity count', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByText(/Connected · 42 entities/)).toBeDefined()
  })

  it('renders provider selector', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    const selects = screen.getAllByRole('combobox')
    expect(selects.length).toBeGreaterThanOrEqual(1)
  })

  it('renders API key input when provider requires key', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByPlaceholderText('sk-or-…')).toBeDefined()
  })

  it('does not render API key input for ollama', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" />)
    expect(screen.queryByPlaceholderText('sk-or-…')).toBeNull()
  })

  it('hides the API key field and shows the download hint for the local provider', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="local" model="onnx-community/Qwen2.5-0.5B-Instruct" />)
    expect(screen.queryByPlaceholderText('sk-or-…')).toBeNull()
    expect(screen.getByText(/First use downloads the model/)).toBeDefined()
    expect(screen.getByText('Qwen2.5 0.5B Instruct')).toBeDefined()
  })

  it('sets the local default model when switching the provider to local', () => {
    const setModel = vi.fn()
    render(<AiHarnessSettingsPanel {...defaultProps} setModel={setModel} />)
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'local' } })
    expect(setModel).toHaveBeenCalledWith('onnx-community/Qwen2.5-0.5B-Instruct')
  })

  it('renders augment toggle', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByText(/Augment with local knowledge/)).toBeDefined()
  })

  it('renders web research toggle', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByText(/Allow web research/)).toBeDefined()
  })

  it('shows status section', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByText('Status')).toBeDefined()
  })

  it('shows Ready when not loading', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByText('Ready')).toBeDefined()
  })

  it('shows Thinking when loading', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} isLoading />)
    expect(screen.getByText('Thinking…')).toBeDefined()
  })

  it('shows active engine model', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} effectiveModel="gpt-4o" />)
    expect(screen.getByText('gpt-4o')).toBeDefined()
  })

  it('shows ollama-specific fields when provider is ollama', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" />)
    expect(screen.getByText(/Ollama Base URL/)).toBeDefined()
    expect(screen.getByText(/CPU only/)).toBeDefined()
  })

  it('does not show ollama fields when provider is openrouter', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="openrouter" />)
    expect(screen.queryByText(/Ollama Base URL/)).toBeNull()
    expect(screen.queryByText(/CPU only/)).toBeNull()
  })

  it('shows refresh Ollama models button for ollama provider', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" />)
    expect(screen.getByLabelText('Refresh Ollama models')).toBeDefined()
  })

  it('calls handleRefreshOllamaModels on refresh click', () => {
    const handleRefresh = vi.fn()
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" handleRefreshOllamaModels={handleRefresh} />)
    fireEvent.click(screen.getByLabelText('Refresh Ollama models'))
    expect(handleRefresh).toHaveBeenCalled()
  })

  it('shows show/hide API key toggle', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByLabelText('Show API key')).toBeDefined()
  })

  it('calls setShowKey on toggle click', () => {
    const setShowKey = vi.fn()
    render(<AiHarnessSettingsPanel {...defaultProps} setShowKey={setShowKey} />)
    fireEvent.click(screen.getByLabelText('Show API key'))
    expect(setShowKey).toHaveBeenCalledWith(true)
  })

  it('shows API key storage notice', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByText(/Stored in this browser only/)).toBeDefined()
  })

  it('shows custom model input', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} />)
    expect(screen.getByPlaceholderText(/Or type a custom engine/)).toBeDefined()
  })

  it('shows engine target description when available', () => {
    render(
      <AiHarnessSettingsPanel
        {...defaultProps}
        selectedEngineTarget={{ slug: 'test', display_name: 'Test Model', description: 'A test model for testing.' }}
      />,
    )
    expect(screen.getByText('Test Model:')).toBeDefined()
    expect(screen.getByText('A test model for testing.')).toBeDefined()
  })
  it('does not commit a half-typed base URL to settings', () => {
    const setOllamaBaseUrl = vi.fn()
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" setOllamaBaseUrl={setOllamaBaseUrl} />)
    const input = screen.getByLabelText('Ollama Base URL')

    // Autosave runs on every keystroke, so a partial host must stay local to
    // the input rather than reaching the settings writer.
    fireEvent.change(input, { target: { value: 'htt' } })
    expect(setOllamaBaseUrl).not.toHaveBeenCalled()

    fireEvent.blur(input)
    expect(setOllamaBaseUrl).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('commits the normalized base URL on blur', () => {
    const setOllamaBaseUrl = vi.fn()
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" setOllamaBaseUrl={setOllamaBaseUrl} />)
    const input = screen.getByLabelText('Ollama Base URL')

    fireEvent.change(input, { target: { value: 'http://localhost:11434/' } })
    fireEvent.blur(input)
    expect(setOllamaBaseUrl).toHaveBeenCalledWith('http://localhost:11434')
  })

  it('associates the base URL label with its input', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" />)
    // The rendered <label for> must point at this exact input's id. Asserting
    // only that some label has the attribute would pass even if BaseUrlInput
    // lost its explicit id, because the component carries its own aria-label.
    const input = document.querySelector('input#field-ollama-base-url')
    expect(input).not.toBeNull()
    const label = document.querySelector('label[for="field-ollama-base-url"]')
    expect(label?.textContent).toBe('Ollama Base URL')
    expect(label?.getAttribute('for')).toBe(input?.getAttribute('id'))
  })

  it('keeps an in-progress edit when hydration lands mid-edit', () => {
    // The panel mounts before loadAISettings() resolves, so a URL typed in
    // that window must survive the stored value arriving.
    const { rerender } = render(
      <AiHarnessSettingsPanel {...defaultProps} provider="ollama" ollamaBaseUrl="http://localhost:11434" />,
    )
    fireEvent.change(screen.getByLabelText('Ollama Base URL'), {
      target: { value: 'http://my-host.local:11434' },
    })

    rerender(
      <AiHarnessSettingsPanel {...defaultProps} provider="ollama" ollamaBaseUrl="http://127.0.0.1:11434" />,
    )

    expect((screen.getByLabelText('Ollama Base URL') as HTMLInputElement).value).toBe(
      'http://my-host.local:11434',
    )
  })

  it('adopts an externally restored value when the field is untouched', () => {
    const { rerender } = render(
      <AiHarnessSettingsPanel {...defaultProps} provider="ollama" ollamaBaseUrl="http://localhost:11434" />,
    )

    rerender(
      <AiHarnessSettingsPanel {...defaultProps} provider="ollama" ollamaBaseUrl="http://127.0.0.1:11434" />,
    )

    expect((screen.getByLabelText('Ollama Base URL') as HTMLInputElement).value).toBe(
      'http://127.0.0.1:11434',
    )
  })

  it('describes a rejected base URL to assistive tech', () => {
    render(<AiHarnessSettingsPanel {...defaultProps} provider="ollama" />)
    const input = screen.getByLabelText('Ollama Base URL')
    fireEvent.change(input, { target: { value: 'https://evil.com' } })
    fireEvent.blur(input)

    const described = input.getAttribute('aria-describedby')
    expect(described).toBeTruthy()
    expect(document.getElementById(described as string)?.textContent).toMatch(/localhost/i)
  })

  it('defaults the local inference device to CPU and allows WebGPU', () => {
    render(
      <AiHarnessSettingsPanel
        {...defaultProps}
        provider="local"
        model="onnx-community/Qwen2.5-0.5B-Instruct"
      />,
    )
    const selects = screen.getAllByRole('combobox')
    const device = selects[selects.length - 1] as HTMLSelectElement
    expect(device.value).toBe('wasm')
    expect(Array.from(device.options).map((o) => o.value)).toEqual(['wasm', 'webgpu'])
  })

  it('reads settings panel copy from the AI catalog (plan 264 #21)', () => {
    aiSettingsSentinels.active = true
    try {
      const { rerender } = render(
        <AiHarnessSettingsPanel {...defaultProps} provider="openrouter" />,
      )
      expect(screen.getByText('CATALOG PROVIDER')).toBeDefined()
      expect(screen.getByText('CATALOG CONNECT DB')).toBeDefined()
      expect(screen.getByText('CATALOG CONNECTED 42')).toBeDefined()
      expect(screen.getByText('CATALOG PROVIDER FIELD')).toBeDefined()
      expect(screen.getByText('CATALOG ENGINE')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG CUSTOM PLACEHOLDER')).toBeDefined()
      expect(screen.getByLabelText('CATALOG CUSTOM ARIA')).toBeDefined()
      expect(screen.getByText('CATALOG API KEY')).toBeDefined()
      expect(screen.getByLabelText('CATALOG SHOW KEY')).toBeDefined()
      expect(screen.getByText('CATALOG API KEY PRIVACY')).toBeDefined()
      expect(screen.getByText('CATALOG AUGMENT')).toBeDefined()
      expect(screen.getByText('CATALOG WEB RESEARCH')).toBeDefined()
      expect(screen.getByText('CATALOG STATUS')).toBeDefined()
      expect(screen.getByText('CATALOG READY')).toBeDefined()
      expect(screen.getByText('CATALOG ACTIVE ENGINE')).toBeDefined()

      rerender(
        <AiHarnessSettingsPanel
          {...defaultProps}
          provider="ollama"
          isLoading
          selectedEngineTarget={null}
        />,
      )
      expect(screen.getByLabelText('CATALOG REFRESH OLLAMA')).toBeDefined()
      expect(screen.getByText('CATALOG OLLAMA URL')).toBeDefined()
      expect(screen.getByText('CATALOG CPU ONLY')).toBeDefined()
      expect(screen.getByText('CATALOG CPU ONLY DESCRIPTION')).toBeDefined()
      expect(screen.getByText('CATALOG THINKING')).toBeDefined()
    } finally {
      aiSettingsSentinels.active = false
    }
  })
})
