import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'
import type { ReactNode } from 'react'
import type * as SharedPrimitives from '../ui/shared-primitives'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ChatResult } from '@/lib/ai'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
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
    FileText: Icon,
    Link2: Icon,
  }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/studio/ai-settings', () => ({
  loadAISettings: vi.fn(() =>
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
  ),
  saveAISettings: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => false,
}))

/** Retrieval record the mocked builder returns (#1447). */
const CHAT_TRACE = {
  augmentation: 'off' as const,
  retrieval: 'lexical' as const,
  servedSignal: 'lexical' as const,
  fallback: 'none' as const,
  query: '',
  candidateCount: 0,
  includedCount: 0,
  omittedCount: 0,
  sources: [],
  research: [],
}

vi.mock('@/lib/ai', () => ({
  sendChatStream: vi.fn(),
  fetchOllamaModels: vi.fn(() => Promise.resolve([])),
  buildMessages: vi.fn(() => []),
  buildMessagesAsync: vi.fn(() => Promise.resolve([{ role: 'user', content: 'hello' }])),
  buildAugmentedMessagesAsync: vi.fn(() =>
    Promise.resolve({ messages: [{ role: 'user', content: 'hello' }], trace: CHAT_TRACE }),
  ),
  useRateLimiter: () => ({ canRequest: () => ({ allowed: true, count: 0, limit: 10 }) }),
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
    SwitchToggle: ({ label }: { label: string }) => (
      <label data-testid="switch-toggle">{label}</label>
    ),
  }
})

const mockEntities = [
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
]

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: mockEntities,
      claims: [],
      startEdit: vi.fn(),
    }),
}))

// AiSessionSwitcher has its own test file; mock it here to keep view tests
// focused on view behavior (the switcher reads IndexedDB via the repository).
vi.mock('./ai-session-switcher', () => ({
  AiSessionSwitcher: () => <div data-testid="ai-session-switcher" />,
}))

import { AIHarnessView } from './ai-harness-view'

describe('AIHarnessView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders the AI Harness header', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByText('AI Harness')).toBeDefined()
  })

  it('renders the Lab badge', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByText('Lab')).toBeDefined()
  })

  it('renders a getting-started prompt when the provider needs setup', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByText('Connect an AI provider')).toBeDefined()
    expect(screen.getByText('Add an API key to ask a hosted model, or switch to Ollama for a local model. Your prompt is sent to the selected provider; your library stays in this browser until you choose to include local context in a request.')).toBeDefined()
    expect(screen.getByText('With local augmentation on, selected notes and claims are included in requests. Turn it off to send only your prompt.')).toBeDefined()
  })

  it('opens provider settings from the getting-started prompt', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByRole('button', { name: 'Open provider settings' }).click() })
    expect(screen.getByText('Hide settings')).toBeDefined()
  })

  it('renders settings toggle button', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByText('Show settings')).toBeDefined()
  })

  it('shows settings panel when toggle clicked', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    expect(screen.getByText('Hide settings')).toBeDefined()
    expect(screen.getByText('Augment with local knowledge')).toBeDefined()
  })

  it('provider dropdown exists in settings panel', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    const selects = screen.getAllByRole('combobox')
    expect(selects.length).toBeGreaterThanOrEqual(1)
  })

  it('API key input field exists when settings open', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    expect(screen.getByPlaceholderText('sk-or-\u2026')).toBeDefined()
  })

  it('chat textarea exists', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByPlaceholderText(/Ask the AI agent/)).toBeDefined()
  })

  it('send button exists', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByLabelText('Send')).toBeDefined()
  })

  it('renders initial assistant message', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    expect(screen.getByText(/AI agent ready to assist/)).toBeDefined()
  })

  it('auto-saves settings (no manual save button)', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    expect(screen.queryByText('Save settings')).toBeNull()
    expect(screen.getByText('Augment with local knowledge')).toBeDefined()
  })

  it('shows status as Ready when not loading', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    expect(screen.getByText('Ready')).toBeDefined()
  })

  it('shows connected database field in settings', async () => {
    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    expect(screen.getByText(/Connected/)).toBeDefined()
  })

  it('sends the custom engine slug to the provider (#844)', async () => {
    const { sendChatStream } = await import('@/lib/ai')
    const mockSend = vi.mocked(sendChatStream)
    mockSend.mockResolvedValue({ content: 'ok', provider: 'openrouter', model: 'openai/gpt-5' })

    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('sk-or-\u2026'), { target: { value: 'sk-or-test-key' } })
      fireEvent.change(screen.getByLabelText('Custom engine or model slug'), { target: { value: 'openai/gpt-5' } })
      fireEvent.change(screen.getByPlaceholderText(/Ask the AI agent/), { target: { value: 'hello' } })
      await Promise.resolve()
    })
    await act(async () => { screen.getByLabelText('Send').click(); await Promise.resolve() })

    await waitFor(() => { expect(mockSend).toHaveBeenCalled() })

    expect(mockSend.mock.calls[0][0].model).toBe('openai/gpt-5')
  })

  it('Stop aborts the in-flight turn (#923)', async () => {
    const { sendChatStream } = await import('@/lib/ai')
    const mockSend = vi.mocked(sendChatStream)
    let capturedSignal: AbortSignal | undefined
    mockSend.mockImplementation((request) => {
      capturedSignal = request.signal
      // A provider that accepted the request and then went silent.
      const { promise, reject } = Promise.withResolvers<ChatResult>()
      request.signal?.addEventListener('abort', () => {
        reject(request.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      })
      return promise
    })

    await act(async () => { render(<AIHarnessView />); await Promise.resolve() })
    await act(() => { screen.getByText('Show settings').click() })
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('sk-or-\u2026'), { target: { value: 'sk-or-test-key' } })
      fireEvent.change(screen.getByPlaceholderText(/Ask the AI agent/), { target: { value: 'hello' } })
      await Promise.resolve()
    })
    await act(async () => { screen.getByLabelText('Send').click(); await Promise.resolve() })

    await waitFor(() => { expect(capturedSignal).toBeDefined() })
    expect(capturedSignal?.aborted).toBe(false)

    // A stray `window.stop` (what an unbound bare `stop` resolves to in a client
    // component) leaves the request running, so this only passes when the hook's
    // own abort callback is wired through.
    await act(async () => {
      screen.getByLabelText('Stop generating').click()
      await Promise.resolve()
    })

    await waitFor(() => { expect(capturedSignal?.aborted).toBe(true) })
    await waitFor(() => { expect(screen.getByLabelText('Send')).toBeDefined() })
  })

})
