import { describe, it, expect, vi, beforeEach } from 'vitest'
import { StrictMode, act } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'

const aiChatSentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/ai')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'ai.harness.suggestions.label': 'CATALOG TRY ASKING',
    'ai.harness.input.placeholder': 'CATALOG INPUT PLACEHOLDER',
    'ai.harness.input.ariaLabel': 'CATALOG INPUT ARIA',
    'ai.harness.stop': 'CATALOG STOP',
    'ai.harness.send': 'CATALOG SEND',
    'ai.harness.cooldown': (s: string) => `CATALOG WAIT ${s}S`,
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = aiChatSentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

const { mockSendChatStream, mockBuildMessagesAsync } = vi.hoisted(() => ({
  mockSendChatStream: vi.fn<(request: ChatRequest, onChunk: (chunk: string) => void) => Promise<ChatResult>>(),
  mockBuildMessagesAsync: vi.fn(),
}))

vi.mock('@/lib/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai')>()
  return {
    ...actual,
    sendChatStream: mockSendChatStream,
    buildMessagesAsync: mockBuildMessagesAsync,
    useRateLimiter: () => ({ canRequest: () => ({ allowed: true, count: 1, limit: 10 }) }),
  }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
    ),
  },
}))

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    Bot: Icon,
    User: Icon,
    Send: Icon,
    Square: Icon,
    Sparkles: Icon,
    Lightbulb: Icon,
    Cpu: Icon,
    Cloud: Icon,
    Route: Icon,
    FileText: Icon,
    Link2: Icon,
  }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

import { AiHarnessChatPanel } from './ai-harness-chat'
import { useAiHarnessChat, type UseAiHarnessChatOptions } from './use-ai-harness-chat'
import type { ChatMessage, ChatRequest, ChatResult } from '@/lib/ai'

const defaultProps = {
  messages: [
    { role: 'assistant' as const, content: 'AI agent ready to assist with knowledge synthesis. Ask me anything about your local knowledge base.' },
  ] as ChatMessage[],
  isLoading: false,
  input: '',
  setInput: vi.fn(),
  handleSend: vi.fn(),
  reducedMotion: false,
  augment: true,
  effectiveModel: 'openrouter/free',
  cooldownMs: 0,
}

describe('AiHarnessChatPanel', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('renders the chat container', () => {
    render(<AiHarnessChatPanel {...defaultProps} />)
    expect(screen.getByPlaceholderText(/Ask the AI agent/)).toBeDefined()
  })

  it('renders messages', () => {
    render(<AiHarnessChatPanel {...defaultProps} />)
    expect(screen.getByText(/AI agent ready to assist/)).toBeDefined()
  })

  it('renders user and assistant messages with different styles', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'What is TRIZ?' },
      { role: 'assistant', content: 'TRIZ is a problem-solving methodology.' },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)
    expect(screen.getByText('What is TRIZ?')).toBeDefined()
    expect(screen.getByText('TRIZ is a problem-solving methodology.')).toBeDefined()
  })

  it('shows Thinking indicator when loading', () => {
    render(<AiHarnessChatPanel {...defaultProps} isLoading />)
    expect(screen.getByText('Thinking…')).toBeDefined()
  })

  it('does not show Thinking indicator when not loading', () => {
    render(<AiHarnessChatPanel {...defaultProps} isLoading={false} />)
    expect(screen.queryByText('Thinking…')).toBeNull()
  })

  it('renders send button', () => {
    render(<AiHarnessChatPanel {...defaultProps} />)
    expect(screen.getByLabelText('Send')).toBeDefined()
  })

  it('disables send button when input is empty', () => {
    render(<AiHarnessChatPanel {...defaultProps} input="" />)
    const sendBtn = screen.getByLabelText('Send')
    expect(sendBtn).toBeDisabled()
  })

  it('enables send button when input has text', () => {
    render(<AiHarnessChatPanel {...defaultProps} input="Hello" />)
    const sendBtn = screen.getByLabelText('Send')
    expect(sendBtn).not.toBeDisabled()
  })

  it('renders Stop button when loading and clicking calls onStop', () => {
    const onStop = vi.fn()
    render(<AiHarnessChatPanel {...defaultProps} input="Hello" isLoading onStop={onStop} />)
    const stopBtn = screen.getByLabelText('Stop generating')
    expect(stopBtn).toBeDefined()
    fireEvent.click(stopBtn)
    expect(onStop).toHaveBeenCalled()
    expect(screen.queryByLabelText('Send')).toBeNull()
  })

  it('disables textarea when loading', () => {
    render(<AiHarnessChatPanel {...defaultProps} isLoading />)
    const textarea = screen.getByPlaceholderText(/Ask the AI agent/)
    expect(textarea).toBeDisabled()
  })

  it('disables textarea during cooldown', () => {
    render(<AiHarnessChatPanel {...defaultProps} cooldownMs={5000} />)
    const textarea = screen.getByPlaceholderText(/Ask the AI agent/)
    expect(textarea).toBeDisabled()
  })

  it('shows cooldown message', () => {
    render(<AiHarnessChatPanel {...defaultProps} cooldownMs={3000} />)
    expect(screen.getByText(/Wait 3s before sending again/)).toBeDefined()
  })

  it('shows augmented indicator when augment is true', () => {
    render(<AiHarnessChatPanel {...defaultProps} augment />)
    expect(screen.getByText('Augmented with local knowledge')).toBeDefined()
  })

  it('shows no augmentation indicator when augment is false', () => {
    render(<AiHarnessChatPanel {...defaultProps} augment={false} />)
    expect(screen.getByText('No augmentation')).toBeDefined()
  })

  it('shows effective model', () => {
    render(<AiHarnessChatPanel {...defaultProps} effectiveModel="gpt-4o" />)
    expect(screen.getByText('gpt-4o')).toBeDefined()
  })

  it('calls setInput on textarea change', () => {
    const setInput = vi.fn()
    render(<AiHarnessChatPanel {...defaultProps} setInput={setInput} />)
    const textarea = screen.getByPlaceholderText(/Ask the AI agent/)
    fireEvent.change(textarea, { target: { value: 'New message' } })
    expect(setInput).toHaveBeenCalledWith('New message')
  })

  it('calls handleSend on Enter key', () => {
    const handleSend = vi.fn()
    render(<AiHarnessChatPanel {...defaultProps} input="Hello" handleSend={handleSend} />)
    const textarea = screen.getByPlaceholderText(/Ask the AI agent/)
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(handleSend).toHaveBeenCalled()
  })

  it('does not call handleSend on Shift+Enter', () => {
    const handleSend = vi.fn()
    render(<AiHarnessChatPanel {...defaultProps} input="Hello" handleSend={handleSend} />)
    const textarea = screen.getByPlaceholderText(/Ask the AI agent/)
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
    expect(handleSend).not.toHaveBeenCalled()
  })

  it('calls handleSend on send button click', () => {
    const handleSend = vi.fn()
    render(<AiHarnessChatPanel {...defaultProps} input="Hello" handleSend={handleSend} />)
    fireEvent.click(screen.getByLabelText('Send'))
    expect(handleSend).toHaveBeenCalled()
  })

  it('textarea has aria-label', () => {
    render(<AiHarnessChatPanel {...defaultProps} />)
    expect(screen.getByLabelText('AI agent message')).toBeDefined()
  })

  it('shows suggestions when provided and conversation is fresh', () => {
    render(
      <AiHarnessChatPanel
        {...defaultProps}
        suggestions={[
          { label: 'Summarize my library', prompt: 'Summarize the main entities.' },
        ]}
      />,
    )
    expect(screen.getByText('Try asking')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Summarize my library' })).toBeDefined()
  })

  it('hides suggestions once the user has typed input', () => {
    render(
      <AiHarnessChatPanel
        {...defaultProps}
        input="Hello"
        suggestions={[{ label: 'Summarize', prompt: 'Summarize.' }]}
      />,
    )
    expect(screen.queryByText('Try asking')).toBeNull()
  })

  it('hides suggestions when messages exist beyond the first', () => {
    render(
      <AiHarnessChatPanel
        {...defaultProps}
        messages={[
          { role: 'assistant', content: 'hi' },
          { role: 'user', content: 'hello' },
        ]}
        suggestions={[{ label: 'Summarize', prompt: 'Summarize.' }]}
      />,
    )
    expect(screen.queryByText('Try asking')).toBeNull()
  })

  it('sends the suggestion prompt via handleSend override when clicked (#846)', () => {
    const handleSend = vi.fn()
    render(
      <AiHarnessChatPanel
        {...defaultProps}
        handleSend={handleSend}
        suggestions={[{ label: 'Summarize my library', prompt: 'Summarize the main entities.' }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Summarize my library' }))
    // The prompt travels as the send override — routing it through setInput
    // first raced the hook's empty-input guard and silently aborted (#846).
    expect(handleSend).toHaveBeenCalledWith('Summarize the main entities.')
  })

  it('renders duplicate content messages independently without key collisions', () => {
    const messages: ChatMessage[] = [
      { id: '1', role: 'user', content: 'Hello' },
      { id: '2', role: 'assistant', content: 'Hello' },
      { id: '3', role: 'user', content: 'Hello' },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)
    const elements = screen.getAllByText('Hello')
    expect(elements.length).toBe(3)
  })

  it('keeps the assistant bubble mounted when streamed content changes (#928)', () => {
    const transcript = (content: string): ChatMessage[] => [
      { id: 'u-1', role: 'user', content: 'hi' },
      { id: 'a-1', role: 'assistant', content },
    ]
    const { rerender } = render(
      <AiHarnessChatPanel {...defaultProps} messages={transcript('Chunk 1')} />,
    )

    // A content-keyed `key` remounts the row on every delta, discarding this
    // marker (and the DOM node) along with it.
    const bubble = screen.getByText('Chunk 1')
    bubble.dataset.probe = 'streamed-bubble'

    rerender(<AiHarnessChatPanel {...defaultProps} messages={transcript('Chunk 1 Chunk 2')} />)

    const updated = screen.getByText('Chunk 1 Chunk 2')
    expect(updated.dataset.probe).toBe('streamed-bubble')
    expect(updated).toBe(bubble)
  })

  it('keeps duplicate-content bubbles distinct when a later one updates (#928)', () => {
    const transcript = (second: string): ChatMessage[] => [
      { id: 'u-1', role: 'user', content: 'Hello' },
      { id: 'u-2', role: 'user', content: second },
    ]
    const { rerender } = render(
      <AiHarnessChatPanel {...defaultProps} messages={transcript('Hello')} />,
    )

    const [first, second] = screen.getAllByText('Hello')
    first.dataset.probe = 'first-bubble'
    second.dataset.probe = 'second-bubble'

    rerender(<AiHarnessChatPanel {...defaultProps} messages={transcript('Hello there')} />)

    expect(screen.getByText('Hello').dataset.probe).toBe('first-bubble')
    expect(screen.getByText('Hello there').dataset.probe).toBe('second-bubble')
  })

  it('renders transcript container as role="log" with aria-live="off"', () => {
    render(<AiHarnessChatPanel {...defaultProps} />)
    const logRegion = screen.getByRole('log', { name: 'AI chat transcript' })
    expect(logRegion).toBeDefined()
    expect(logRegion.getAttribute('aria-live')).toBe('off')
  })

  it('announces a turn once the completion counter advances', () => {
    const { rerender } = render(<AiHarnessChatPanel {...defaultProps} completedTurns={0} />)
    const statusRegion = screen.getByRole('status')
    expect(statusRegion.textContent).toBe('')

    // Turn in flight: nothing to announce yet.
    rerender(<AiHarnessChatPanel {...defaultProps} isLoading completedTurns={0} />)
    expect(statusRegion.textContent).toBe('')

    // Turn finished with the hook reporting one completed turn.
    rerender(<AiHarnessChatPanel {...defaultProps} completedTurns={1} />)
    expect(statusRegion.textContent).toBe('Response complete')

    // Re-rendering with the same counter (as StrictMode's double-invoked
    // effect does) must not speak the turn a second time.
    rerender(<AiHarnessChatPanel {...defaultProps} completedTurns={1} />)
    expect(statusRegion.textContent).toBe('Response complete')
  })

  it('stays silent when a turn fails at the provider', () => {
    // A rejected turn appends an `[Error] …` bubble and leaves the counter
    // alone, so all the panel sees is isLoading dropping again.
    const { rerender } = render(<AiHarnessChatPanel {...defaultProps} completedTurns={0} />)
    const statusRegion = screen.getByRole('status')

    rerender(<AiHarnessChatPanel {...defaultProps} isLoading completedTurns={0} />)
    rerender(<AiHarnessChatPanel {...defaultProps} isLoading={false} completedTurns={0} />)

    expect(statusRegion.textContent).toBe('')
  })

  it('announces a failed turn through the alert region', () => {
    // The transcript is `aria-live="off"`, so a provider failure would otherwise
    // be silent for screen readers: the error bubble is appended but never
    // spoken (review on #926).
    const { rerender } = render(<AiHarnessChatPanel {...defaultProps} failedTurns={0} />)
    expect(screen.getByRole('alert').textContent).toBe('')

    rerender(<AiHarnessChatPanel {...defaultProps} failedTurns={1} />)
    expect(screen.getByRole('alert').textContent).toBe('Response failed')

    // Idempotent per turn: an unchanged counter (a re-render, or StrictMode
    // re-running the effect) must not speak the failure twice.
    rerender(<AiHarnessChatPanel {...defaultProps} failedTurns={1} />)
    expect(screen.getByRole('alert').textContent).toBe('Response failed')
  })

  it('does not announce a failure when the turn merely aborted', () => {
    const { rerender } = render(<AiHarnessChatPanel {...defaultProps} isLoading failedTurns={0} />)
    // An abort never advances the counter, so the region stays empty.
    rerender(<AiHarnessChatPanel {...defaultProps} failedTurns={0} />)
    expect(screen.getByRole('alert').textContent).toBe('')
  })

  it('stays silent when the user stops a turn', () => {
    // Stop aborts the stream: the hook returns early, adds nothing, and the
    // counter stays put.
    const { rerender } = render(<AiHarnessChatPanel {...defaultProps} completedTurns={2} />)
    const statusRegion = screen.getByRole('status')

    rerender(<AiHarnessChatPanel {...defaultProps} isLoading completedTurns={2} />)
    rerender(<AiHarnessChatPanel {...defaultProps} isLoading={false} completedTurns={2} />)

    expect(statusRegion.textContent).toBe('')
  })

  it('clears the announcement between turns so the next completion speaks', () => {
    const { rerender } = render(<AiHarnessChatPanel {...defaultProps} completedTurns={1} />)
    const statusRegion = screen.getByRole('status')
    rerender(<AiHarnessChatPanel {...defaultProps} completedTurns={2} />)
    expect(statusRegion.textContent).toBe('Response complete')

    // A live region whose text never changes is not re-announced, so the next
    // turn has to empty it before it can speak again.
    rerender(<AiHarnessChatPanel {...defaultProps} isLoading completedTurns={2} />)
    expect(statusRegion.textContent).toBe('')

    rerender(<AiHarnessChatPanel {...defaultProps} completedTurns={3} />)
    expect(statusRegion.textContent).toBe('Response complete')
  })

  it('does not announce a turn that completed before the panel mounted', () => {
    render(<AiHarnessChatPanel {...defaultProps} completedTurns={4} />)
    expect(screen.getByRole('status').textContent).toBe('')
  })
})

describe('AiHarnessChatPanel reply metadata', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('renders reply detail for an assistant message with metadata', () => {
    const messages: ChatMessage[] = [
      { id: 'u-1', role: 'user', content: 'hi' },
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail).toBeDefined()
    expect(detail.textContent).toContain('Remote')
    expect(detail.textContent).toContain('OpenRouter')
    expect(detail.textContent).toContain('openrouter/auto')
    expect(detail.textContent).toContain('Router')
  })

  it('renders local context for a local provider reply', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'local',
          requestedTarget: 'onnx-community/Qwen2.5-0.5B-Instruct',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail.textContent).toContain('Local')
    expect(detail.textContent).toContain('onnx-community/Qwen2.5-0.5B-Instruct')
  })

  it('renders model kind label for a concrete model target', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openai/gpt-4o-mini',
          targetKind: 'model',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail.textContent).toContain('Model')
    expect(detail.textContent).toContain('openai/gpt-4o-mini')
  })

  it('shows serving model only when explicitly reported and different from requested', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
          servingModel: 'openai/gpt-4o-mini',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail.textContent).toContain('Served by')
    expect(detail.textContent).toContain('openai/gpt-4o-mini')
  })

  it('hides serving model when it matches the requested target', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openai/gpt-4o-mini',
          targetKind: 'model',
          servingModel: 'openai/gpt-4o-mini',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail.textContent).not.toContain('Served by')
  })

  it('shows request ID, usage, and finish reason when reported (#1463)', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
          servingModel: 'openai/gpt-4o-mini',
          requestId: 'gen-abc123',
          usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          finishReason: 'stop',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail.textContent).toContain('Request')
    expect(detail.textContent).toContain('gen-abc123')
    expect(detail.textContent).toContain('Tokens')
    expect(detail.textContent).toContain('in 100')
    expect(detail.textContent).toContain('out 50')
    expect(detail.textContent).toContain('total 150')
    expect(detail.textContent).toContain('Finish')
    expect(detail.textContent).toContain('stop')
  })

  it('shows partial usage without fabricating missing fields (#1463)', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
          usage: { promptTokens: 42 },
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    expect(detail.textContent).toContain('in 42')
    // "out" and "total" must not appear as usage labels — use word-boundary
    // checks to avoid matching substrings of "OpenRouter" or "Requested".
    expect(detail.textContent).not.toMatch(/\bout \d/)
    expect(detail.textContent).not.toMatch(/\btotal \d/)
  })

  it('hides request ID, usage, and finish reason when absent (#1463)', () => {
    const messages: ChatMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Hello',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const detail = screen.getByRole('note', { name: 'Reply target detail' })
    // Use label-with-colon patterns to avoid matching "Requested".
    expect(detail.textContent).not.toMatch(/Request:/)
    expect(detail.textContent).not.toMatch(/Tokens:/)
    expect(detail.textContent).not.toMatch(/Finish:/)
  })

  it('does not render reply detail for messages without metadata', () => {
    const messages: ChatMessage[] = [
      { id: 'u-1', role: 'user', content: 'hi' },
      { id: 'a-1', role: 'assistant', content: 'Hello' },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    expect(screen.queryByRole('note', { name: 'Reply target detail' })).toBeNull()
  })

  it('does not render reply detail for user messages even with metadata', () => {
    const messages: ChatMessage[] = [
      {
        id: 'u-1',
        role: 'user',
        content: 'hi',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    expect(screen.queryByRole('note', { name: 'Reply target detail' })).toBeNull()
  })

  it('renders distinct metadata for each reply after target switches', () => {
    const messages: ChatMessage[] = [
      { id: 'u-1', role: 'user', content: 'first' },
      {
        id: 'a-1',
        role: 'assistant',
        content: 'Routed answer',
        replyMeta: {
          provider: 'openrouter',
          requestedTarget: 'openrouter/auto',
          targetKind: 'router',
        },
      },
      { id: 'u-2', role: 'user', content: 'second' },
      {
        id: 'a-2',
        role: 'assistant',
        content: 'Local answer',
        replyMeta: {
          provider: 'local',
          requestedTarget: 'onnx-community/Qwen2.5-0.5B-Instruct',
        },
      },
    ]
    render(<AiHarnessChatPanel {...defaultProps} messages={messages} />)

    const details = screen.getAllByRole('note', { name: 'Reply target detail' })
    expect(details).toHaveLength(2)
    expect(details[0]?.textContent).toContain('openrouter/auto')
    expect(details[0]?.textContent).toContain('Remote')
    expect(details[1]?.textContent).toContain('onnx-community/Qwen2.5-0.5B-Instruct')
    expect(details[1]?.textContent).toContain('Local')
  })
})

/** Baseline hook options for the session harness; tests only drive the provider. */
const chatOptions: UseAiHarnessChatOptions = {
  provider: 'local',
  model: 'onnx-community/Qwen2.5-0.5B-Instruct',
  apiKey: '',
  augment: false,
  allowWebResearch: false,
  ollamaCpuOnly: false,
  ollamaBaseUrl: 'http://localhost:11434',
  localDevice: 'wasm',
  entities: [],
  claims: [],
  requiresKey: false,
}

/** The panel wired to the real hook, so announcements follow real turn outcomes. */
const ChatPanelWithSession = () => {
  const chat = useAiHarnessChat({ ...chatOptions })
  return (
    <div>
      <button type="button" onClick={() => { void chat.handleSend('hello') }}>send</button>
      <AiHarnessChatPanel
        messages={chat.messages}
        isLoading={chat.isLoading}
        completedTurns={chat.completedTurns}
        failedTurns={chat.failedTurns}
        input={chat.input}
        setInput={chat.setInput}
        handleSend={chat.handleSend}
        onStop={chat.stop}
        reducedMotion={false}
        augment={false}
        effectiveModel="local/qwen"
      />
    </div>
  )
}

describe('AiHarnessChatPanel completion announcements', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockBuildMessagesAsync.mockResolvedValue([{ role: 'user', content: 'hello' }])
  })

  it('announces a successful streamed turn, exactly once', async () => {
    mockSendChatStream.mockImplementation(async (_request, onChunk) => {
      onChunk('Hello')
      onChunk(' world')
      return { content: 'Hello world', provider: 'local', model: chatOptions.model }
    })
    // StrictMode double-invokes effects; the announcement must still land once.
    const { rerender } = render(<StrictMode><ChatPanelWithSession /></StrictMode>)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'send' }))
    })

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('Response complete')
    })
    // One region, one message: the completion is spoken once, not per token.
    expect(screen.getAllByRole('status')).toHaveLength(1)

    // An unchanged counter (a re-render, or StrictMode re-running the effect)
    // must not clear and re-announce the same turn.
    rerender(<StrictMode><ChatPanelWithSession /></StrictMode>)
    expect(screen.getByRole('status').textContent).toBe('Response complete')
  })

  it('does not announce a turn the provider rejected', async () => {
    mockSendChatStream.mockRejectedValue(new Error('provider exploded'))
    render(<ChatPanelWithSession />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'send' }))
    })

    // The error bubble is the turn's terminal state — assert after it lands so
    // the silent-status check cannot pass before the turn settles.
    await waitFor(() => {
      // The mapped copy from #927: a provider failure never dumps raw text.
      expect(screen.getByText(/\[Error\] The provider returned an unexpected error\./)).toBeDefined()
    })
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('does not announce a turn the user stopped', async () => {
    // Stop, and a turn superseded by the next send, both surface as an
    // AbortError: the hook returns early and adds nothing to the transcript.
    mockSendChatStream.mockRejectedValue(new DOMException('Aborted', 'AbortError'))
    render(<ChatPanelWithSession />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'send' }))
    })

    // The composer re-enabling is the turn's terminal state — assert after it
    // so the silent-status check cannot pass before the turn settles.
    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Ask the AI agent/)).not.toBeDisabled()
    })
    expect(screen.queryByText(/\[Error\]/)).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('reads composer copy from the AI catalog (plan 264 #21)', () => {
    aiChatSentinels.active = true
    try {
      const { rerender } = render(
        <AiHarnessChatPanel
          {...defaultProps}
          cooldownMs={2500}
          suggestions={[{ label: 'Suggest', prompt: 'Suggest prompt' }]}
        />,
      )
      expect(screen.getByPlaceholderText('CATALOG INPUT PLACEHOLDER')).toBeDefined()
      expect(screen.getByLabelText('CATALOG INPUT ARIA')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG SEND' })).toHaveAttribute(
        'title',
        'CATALOG SEND',
      )
      expect(screen.getByText('CATALOG TRY ASKING')).toBeDefined()
      expect(screen.getByText('CATALOG WAIT 3S')).toBeDefined()
      rerender(<AiHarnessChatPanel {...defaultProps} isLoading />)
      expect(screen.getByRole('button', { name: 'CATALOG STOP' })).toHaveAttribute(
        'title',
        'CATALOG STOP',
      )
    } finally {
      aiChatSentinels.active = false
    }
  })
})
