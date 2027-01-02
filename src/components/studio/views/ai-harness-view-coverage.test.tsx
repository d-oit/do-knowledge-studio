import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import type { ReactNode } from 'react'
import type * as SharedPrimitives from '../ui/shared-primitives'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

// Hoisted so vi.mock factories (hoisted above imports) can reference these mocks.
const aiMocks = vi.hoisted(() => {
  const mockSendChatStream = vi.fn()
  const mockFetchOllamaModels = vi.fn(() => Promise.resolve(['llama3']))
  const mockBuildMessages = vi.fn(() => [])
  const mockBuildMessagesAsync = vi.fn(() => Promise.resolve([]))
  const mockLoadAISettings = vi.fn(() =>
    Promise.resolve({
      provider: 'openrouter',
      model: 'openrouter/free',
      apiKey: '',
      augmentWithLocal: true,
      ollamaCpuOnly: false,
      allowWebResearch: false,
      ollamaBaseUrl: 'http://localhost:11434',
      localDevice: 'wasm',
    }),
  )
  const mockSaveAISettings = vi.fn((_s: Record<string, unknown>) => Promise.resolve())
  // Shaped like a real `ResearchResult`: the receipt reads title/content to
  // record what entered the prompt (#1459).
  const mockFetchUrls = vi.fn(() =>
    Promise.resolve([
      {
        success: true,
        url: 'https://example.com',
        title: 'Example',
        content: 'Fetched page body',
      },
    ]),
  )
  return {
    mockSendChatStream,
    mockFetchOllamaModels,
    mockBuildMessages,
    mockBuildMessagesAsync,
    mockLoadAISettings,
    mockSaveAISettings,
    mockFetchUrls,
  }
})

const rateLimitState = vi.hoisted(() => ({
  decision: { allowed: true, count: 0, limit: 10, retryAfterMs: 5000 },
}))

const storeState = vi.hoisted(() => ({
  mockEntities: [
    {
      id: 'ent-1',
      name: 'Test Entity',
      type: 'concept' as const,
      description: 'A test concept',
      content: '# Hello',
      tags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      links: [],
    },
  ],
}))

vi.mock('framer-motion', () => ({
  motion: {
    div: ({
      children,
      initial: _i,
      animate: _a,
      transition: _t,
      ...props
    }: { children?: ReactNode; [key: string]: unknown }) => (
      <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    FlaskConical: Icon,
    // Research receipt panel icons (#1459).
    FileText: Icon,
    ExternalLink: Icon,
    ShieldOff: Icon,
    Trash2: Icon,
    Bot: Icon,
    User: Icon,
    Send: Icon,
    Square: Icon,
    Settings: Icon,
    Database: Icon,
    Key: Icon,
    Cpu: Icon,
    Cloud: Icon,
    Route: Icon,
    Plug: Icon,
    Check: Icon,
    BookOpen: Icon,
    Sparkles: Icon,
    Zap: Icon,
    RefreshCw: Icon,
    Globe: Icon,
    KeyRound: Icon,
    Lightbulb: Icon,
  }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/studio/ai-settings', () => ({
  loadAISettings: () => aiMocks.mockLoadAISettings(),
  saveAISettings: (s: Record<string, unknown>) => aiMocks.mockSaveAISettings(s),
}))

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => false,
}))

vi.mock('@/lib/ai', () => ({
  sendChatStream: aiMocks.mockSendChatStream,
  fetchOllamaModels: aiMocks.mockFetchOllamaModels,
  buildMessages: aiMocks.mockBuildMessages,
  buildMessagesAsync: aiMocks.mockBuildMessagesAsync,
  useRateLimiter: () => ({ canRequest: () => rateLimitState.decision }),
  PROVIDER_LABELS: {
    openrouter: 'OpenRouter',
    ollama: 'Ollama (local)',
    local: 'Local (in-browser)',
    'chrome-ai': 'Chrome built-in AI (on-device)',
  },
  OPENROUTER_ROUTERS: [{ slug: 'openrouter/auto', display_name: 'Auto Router' }],
  OPENROUTER_MODELS: [{ slug: 'openai/gpt-4o-mini', display_name: 'GPT-4o Mini' }],
  DEFAULT_LOCAL_MODELS: [{ id: 'onnx-community/Qwen2.5-0.5B-Instruct', displayName: 'Qwen2.5 0.5B Instruct', dtype: 'q4' }],
  LOCAL_PROVIDER_ID: 'local',
  LOCAL_DEFAULT_DEVICE: 'wasm',
  isChromeAIAvailable: () => Promise.resolve(false),
  validateOllamaUrl: (u: string) => u.replace(/\/+$/, ''),
  OPENROUTER_DEFAULT_TARGETS: [
    { slug: 'openrouter/auto', display_name: 'Auto Router' },
    { slug: 'openai/gpt-4o-mini', display_name: 'GPT-4o Mini' },
  ],
}))

vi.mock('@/lib/ai/types', () => ({
  DEFAULT_MODEL: { openrouter: 'openrouter/free', ollama: 'llama3' },
  OLLAMA_DEFAULT_MODELS: ['llama3', 'mistral'],
  DEFAULT_OLLAMA_BASE_URL: 'http://localhost:11434',
}))

// Keep the module's other exports: the research receipt derives what entered
// the prompt from the same selector the prompt builder uses (#1459), so a mock
// that drops them makes the receipt path throw.
vi.mock('@/lib/ai/research', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/research')>()
  return {
    ...actual,
    extractUrls: (text: string) => (text.includes('http') ? ['https://example.com'] : []),
    fetchUrls: aiMocks.mockFetchUrls,
  }
})

vi.mock('./ai-harness-settings', () => ({
  PROVIDERS: [
    { id: 'openrouter', label: 'OpenRouter', requiresKey: true },
    { id: 'ollama', label: 'Ollama (local)', requiresKey: false },
  ],
  Field: ({ label, children }: { label: string; children?: ReactNode }) => (
    <div data-testid="field">
      <span>{label}</span>
      {children}
    </div>
  ),
}))

vi.mock('../ui/shared-primitives', async () => {
  // Keep the real view chrome (the hero header holds the settings toggle).
  const actual = await vi.importActual<typeof SharedPrimitives>('../ui/shared-primitives')
  return {
    ...actual,
    SwitchToggle: ({
      label,
      checked,
      onToggle,
    }: {
      label: string
      checked?: boolean
      onToggle?: () => void
    }) => (
      <button
        data-testid="switch-toggle"
        data-checked={String(Boolean(checked))}
        onClick={() => onToggle?.()}
      >
        {label}
      </button>
    ),
  }
})

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: storeState.mockEntities,
      claims: [],
    }),
}))

// AiSessionSwitcher has its own test file; mock it here to keep view tests
// focused on view behavior (the switcher reads IndexedDB via the repository).
vi.mock('./ai-session-switcher', () => ({
  AiSessionSwitcher: () => <div data-testid="ai-session-switcher" />,
}))

import { AIHarnessView } from './ai-harness-view'
import { AI_SETTINGS_SAVE_DEBOUNCE_MS } from './use-debounced-settings-save'

const sendMessage = async (text: string) => {
  const textarea = screen.getByPlaceholderText(/Ask the AI agent/)
  fireEvent.change(textarea, { target: { value: text } })
  fireEvent.click(screen.getByLabelText('Send'))
  await act(async () => {
    await Promise.resolve()
  })
  await act(async () => {
    await Promise.resolve()
  })
}

describe('AIHarnessView branch coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rateLimitState.decision = { allowed: true, count: 0, limit: 10, retryAfterMs: 5000 }
    aiMocks.mockSendChatStream.mockImplementation(() => Promise.resolve())
    aiMocks.mockFetchOllamaModels.mockImplementation(() => Promise.resolve(['llama3']))
    aiMocks.mockBuildMessages.mockReturnValue([])
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('does not send when input is empty', async () => {
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByLabelText('Send'))
    expect(aiMocks.mockSendChatStream).not.toHaveBeenCalled()
  })

  it('shows error toast when no API key and provider requires it', async () => {
    await act(async () => {
      render(<AIHarnessView />)
    })
    await sendMessage('Hello')
    const { toast } = await import('sonner')
    expect(toast.error).toHaveBeenCalledWith('Set an API key in settings to send messages.')
    expect(aiMocks.mockSendChatStream).not.toHaveBeenCalled()
  })

  it('sends message and streams response', async () => {
    aiMocks.mockSendChatStream.mockImplementation(
      async (_opts: unknown, onChunk: (c: string) => void) => {
        onChunk('chunk1')
      },
    )
    await act(async () => {
      render(<AIHarnessView />)
    })
    // Open settings, set API key, then send
    fireEvent.click(screen.getByText('Show settings'))
    const keyInput = screen.getByPlaceholderText('sk-or-\u2026')
    fireEvent.change(keyInput, { target: { value: 'test-key' } })
    await sendMessage('Hello')
    await waitFor(() => {
      expect(aiMocks.mockSendChatStream).toHaveBeenCalled()
    })
    expect(aiMocks.mockBuildMessagesAsync).toHaveBeenCalled()
  })

  it('adds error message when sendChatStream throws', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    aiMocks.mockSendChatStream.mockRejectedValue(new Error('boom'))
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByText('Show settings'))
    const keyInput = screen.getByPlaceholderText('sk-or-\u2026')
    fireEvent.change(keyInput, { target: { value: 'test-key' } })
    await sendMessage('Hello')
    await waitFor(() => {
      expect(screen.getByText(/\[Error\] The provider returned an unexpected error\./)).toBeDefined()
    })
    consoleSpy.mockRestore()
  })

  it('adds rate-limited assistant message when rate limited', async () => {
    rateLimitState.decision = { allowed: false, count: 10, limit: 10, retryAfterMs: 5000 }
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByText('Show settings'))
    const keyInput = screen.getByPlaceholderText('sk-or-\u2026')
    fireEvent.change(keyInput, { target: { value: 'test-key' } })
    await sendMessage('Hello')
    await waitFor(() => {
      expect(screen.getByText(/rate-limited/)).toBeDefined()
    })
  })

  it('fetches URLs when web research is allowed', async () => {
    aiMocks.mockSendChatStream.mockImplementation(() => Promise.resolve())
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByText('Show settings'))
    const keyInput = screen.getByPlaceholderText('sk-or-\u2026')
    fireEvent.change(keyInput, { target: { value: 'test-key' } })
    // Click the "Allow web research" toggle explicitly
    fireEvent.click(screen.getByText('Allow web research'))
    await sendMessage('Check https://example.com')
    await waitFor(() => {
      expect(aiMocks.mockSendChatStream).toHaveBeenCalled()
    })
    expect(aiMocks.mockFetchUrls).toHaveBeenCalled()
  })

  it('handles abort error without adding message', async () => {
    const abortError = new DOMException('Aborted', 'AbortError')
    aiMocks.mockSendChatStream.mockRejectedValue(abortError)
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByText('Show settings'))
    const keyInput = screen.getByPlaceholderText('sk-or-\u2026')
    fireEvent.change(keyInput, { target: { value: 'test-key' } })
    await sendMessage('Hello')
    // Wait for loading to finish (abort path returns early without an error message)
    await waitFor(() => {
      expect(screen.getByText('Ready')).toBeDefined()
    })
    expect(screen.queryByText(/\[Error\]/)).toBeNull()
  })

  it('does not rewrite the settings it just loaded, and saves an edited one', async () => {
    await act(async () => {
      render(<AIHarnessView />)
    })
    // Opening the view must not write the record it just read back: that was a
    // redundant AES-GCM encryption plus IndexedDB write on every visit.
    expect(aiMocks.mockSaveAISettings).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Show settings'))
    const keyInput = screen.getByPlaceholderText('sk-or-\u2026')
    fireEvent.change(keyInput, { target: { value: 'edited-key' } })

    await waitFor(() => {
      expect(aiMocks.mockSaveAISettings).toHaveBeenCalled()
    })
  })

  it('fetches ollama models on refresh button click', async () => {
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByText('Show settings'))
    // Switch provider to ollama so the refresh button appears
    const providerSelect = screen.getAllByRole('combobox')[0]
    fireEvent.change(providerSelect, { target: { value: 'ollama' } })
    fireEvent.click(screen.getByLabelText('Refresh Ollama models'))
    await waitFor(() => {
      expect(aiMocks.mockFetchOllamaModels).toHaveBeenCalled()
    })
  })

  it('falls back to default models when fetch returns none', async () => {
    aiMocks.mockFetchOllamaModels.mockResolvedValue([])
    await act(async () => {
      render(<AIHarnessView />)
    })
    fireEvent.click(screen.getByText('Show settings'))
    const providerSelect = screen.getAllByRole('combobox')[0]
    fireEvent.change(providerSelect, { target: { value: 'ollama' } })
    fireEvent.click(screen.getByLabelText('Refresh Ollama models'))
    await waitFor(() => {
      expect(aiMocks.mockFetchOllamaModels).toHaveBeenCalled()
    })
  })

  it('keeps the Plan 155 guard: an uncommitted base URL is never persisted', async () => {
    vi.useFakeTimers()
    try {
      await act(async () => {
        render(<AIHarnessView />)
        await Promise.resolve()
      })
      fireEvent.click(screen.getByText('Show settings'))
      fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ollama' } })

      const baseUrl = screen.getByLabelText('Ollama Base URL')
      const writesWithBaseUrl = (value: string) =>
        aiMocks.mockSaveAISettings.mock.calls.filter(
          ([written]) => written.ollamaBaseUrl === value,
        )

      // Typing only updates the input's local draft; the autosave must not see
      // the half-typed host even after the debounce window elapses.
      fireEvent.change(baseUrl, { target: { value: 'http://loc' } })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AI_SETTINGS_SAVE_DEBOUNCE_MS * 2)
      })
      expect(writesWithBaseUrl('http://loc')).toEqual([])

      // Committing on blur persists the accepted value: a valid edit is never lost.
      fireEvent.blur(baseUrl)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AI_SETTINGS_SAVE_DEBOUNCE_MS * 2)
      })
      expect(writesWithBaseUrl('http://loc')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
