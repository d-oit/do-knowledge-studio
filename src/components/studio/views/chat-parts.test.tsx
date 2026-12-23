import { describe, it, expect, vi } from 'vitest'
import { createRef } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'

const aiCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/ai')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'ai.chat.welcome.title': 'CATALOG WELCOME TITLE',
    'ai.chat.welcome.description': 'CATALOG WELCOME DESCRIPTION',
    'ai.chat.capabilities.label': 'CATALOG CAPABILITIES LABEL',
    'ai.chat.capabilities.search': 'CATALOG CAPABILITY SEARCH',
    'ai.chat.capabilities.synthesize': 'CATALOG CAPABILITY SYNTHESIZE',
    'ai.chat.capabilities.sources': 'CATALOG CAPABILITY SOURCES',
    'ai.chat.suggestions.label': 'CATALOG SUGGESTIONS LABEL',
    'ai.chat.suggestions.suffixLabel': 'CATALOG TRY:',
    'ai.chat.suggestions.summarize.label': 'CATALOG SUGGESTION SUMMARY',
    'ai.chat.suggestions.summarize.query': 'CATALOG QUERY SUMMARY',
    'ai.chat.suggestions.people.label': 'CATALOG SUGGESTION PEOPLE',
    'ai.chat.suggestions.people.query': 'CATALOG QUERY PEOPLE',
    'ai.chat.suggestions.triz.label': 'CATALOG SUGGESTION TRIZ',
    'ai.chat.suggestions.triz.query': 'CATALOG QUERY TRIZ',
    'ai.chat.typing.aria': 'CATALOG TYPING ARIA',
    'ai.chat.status.localSearch': 'CATALOG LOCAL SEARCH',
    'ai.chat.input.shortcutHint': 'CATALOG SHORTCUT HINT',
    'ai.chat.input.placeholder': 'CATALOG INPUT PLACEHOLDER',
    'ai.chat.input.ariaLabel': 'CATALOG CHAT MESSAGE',
    'ai.chat.send.label': 'CATALOG SEND MESSAGE',
    'ai.chat.clear.label': 'CATALOG CLEAR CHAT HISTORY',
    'ai.chat.clear.button': 'CATALOG CLEAR',
    'ai.chat.roles.user': 'CATALOG YOU: ',
    'ai.chat.roles.assistant': 'CATALOG ASSISTANT: ',
    'ai.chat.citations.used': (n: string) => `CATALOG USED ${n}`,
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = aiCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

import {
  WelcomePanel,
  MessageList,
  SuggestionsBar,
  InputBar,
  TypingIndicator,
  CitationDisclosure,
} from './chat-view'
import type { ChatMessage } from '@/lib/studio/types'

vi.mock('framer-motion', async () => (await import('@/test/chat-mocks')).framerMotionMock)
vi.mock('lucide-react', async () => (await import('@/test/chat-mocks')).lucideIconsMock)
vi.mock('react-markdown', async () => (await import('@/test/chat-mocks')).markdownMock)
vi.mock('@/lib/utils', async () => (await import('@/test/chat-mocks')).cnMock)
vi.mock('../voice-input', async () => (await import('@/test/chat-mocks')).voiceInputMock)

const userMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'u1',
  role: 'user',
  content: 'Hello',
  timestamp: '2026-08-14T00:00:00.000Z',
  ...overrides,
})

const assistantMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'a1',
  role: 'assistant',
  content: 'Hi there',
  timestamp: '2026-08-14T00:00:00.000Z',
  ...overrides,
})

/** The prompt chips both WelcomePanel and SuggestionsBar render. Keeping the
 * expected (label, query) pairs here locks the keyboard-visible contract: every
 * chip must expose its label as the accessible name and dispatch the full query. */
const EXPECTED_SUGGESTIONS = [
  { label: 'Summarize recent projects', query: 'Give me a summary of the projects in my library.' },
  { label: 'Key people', query: 'Who are the key people in my knowledge base?' },
  { label: 'What is TRIZ useful for?', query: 'What is the TRIZ contradiction matrix useful for?' },
]

/**
 * Shared suggestion-chip contract exercised for both WelcomePanel and
 * SuggestionsBar: every chip exposes its label as the accessible name, sends
 * the full query on click, and is a native focusable button.
 */
const expectSuggestionChipContract = (renderChips: (onSend: (query: string) => void) => void) => {
  it.each(EXPECTED_SUGGESTIONS)('chip "$label" exposes its label as the accessible name and sends the full query', ({ label, query }) => {
    const onSend = vi.fn()
    renderChips(onSend)
    fireEvent.click(screen.getByRole('button', { name: label }))
    expect(onSend).toHaveBeenCalledWith(query)
  })

  it('renders suggestion chips as native focusable buttons (keyboard activatable via Enter/Space)', () => {
    renderChips(vi.fn())
    const chips = screen.getAllByRole('button')
    expect(chips.length).toBe(EXPECTED_SUGGESTIONS.length)
    chips.forEach((chip) => {
      expect(chip.tagName).toBe('BUTTON')
      expect(chip).not.toBeDisabled()
      expect(chip.tabIndex).toBe(0)
      expect(chip.className).toContain('min-h-touch')
    })
  })
}

describe('WelcomePanel', () => {
  it('renders capability and suggestion copy', () => {
    render(<WelcomePanel reducedMotion={false} onSend={vi.fn()} />)
    expect(screen.getByText('Ask your library')).toBeDefined()
    expect(screen.getByText('What you can ask')).toBeDefined()
    expect(screen.getAllByText('Summarize recent projects').length).toBeGreaterThanOrEqual(1)
  })

  it('calls onSend with the suggestion query on click', () => {
    const onSend = vi.fn()
    render(<WelcomePanel reducedMotion={false} onSend={onSend} />)
    fireEvent.click(screen.getAllByText('Key people')[0])
    expect(onSend).toHaveBeenCalledWith('Who are the key people in my knowledge base?')
  })

  expectSuggestionChipContract((onSend) =>
    render(<WelcomePanel reducedMotion={false} onSend={onSend} />),
  )
})

describe('MessageList', () => {
  const baseProps = {
    reducedMotion: false,
    showCitations: null,
    onToggleCitations: vi.fn(),
    onCitationClick: vi.fn(),
  }

  it('renders user and assistant message content', () => {
    render(<MessageList chat={[userMsg(), assistantMsg()]} {...baseProps} />)
    expect(screen.getByText('Hello')).toBeDefined()
    expect(screen.getByText('Hi there')).toBeDefined()
  })

  it('announces sender roles via sr-only labels', () => {
    render(<MessageList chat={[userMsg(), assistantMsg()]} {...baseProps} />)
    const you = screen.getByText(/^You:$/)
    const assistant = screen.getByText(/^Assistant:$/)
    expect(you.className).toContain('sr-only')
    expect(assistant.className).toContain('sr-only')
  })

  it('renders assistant content through Markdown', () => {
    render(<MessageList chat={[assistantMsg({ content: '**bold**' })]} {...baseProps} />)
    expect(screen.getByTestId('markdown')).toBeDefined()
  })

  it('toggles citations via onToggleCitations', () => {
    const onToggleCitations = vi.fn()
    const msg = assistantMsg({
      citations: [{ entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet' }],
    })
    render(
      <MessageList
        chat={[msg]}
        {...baseProps}
        onToggleCitations={onToggleCitations}
      />,
    )
    const toggle = screen.getByRole('button', { name: /Used 1 local item/ })
    fireEvent.click(toggle)
    expect(onToggleCitations).toHaveBeenCalledWith('a1')
  })

  it('reflects the expanded citation state via aria-expanded', () => {
    const msg = assistantMsg({
      citations: [{ entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet' }],
    })
    const { rerender } = render(<MessageList chat={[msg]} {...baseProps} showCitations="a1" />)
    expect(screen.getByRole('button', { name: /Used 1 local item/ })).toHaveAttribute('aria-expanded', 'true')
    rerender(<MessageList chat={[msg]} {...baseProps} showCitations={null} />)
    expect(screen.getByRole('button', { name: /Used 1 local item/ })).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens a cited entity via onCitationClick', () => {
    const onCitationClick = vi.fn()
    const msg = assistantMsg({
      citations: [{ entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet' }],
    })
    render(
      <MessageList
        chat={[msg]}
        {...baseProps}
        showCitations="a1"
        onCitationClick={onCitationClick}
      />,
    )
    fireEvent.click(screen.getByText('Entity One'))
    expect(onCitationClick).toHaveBeenCalledWith('e1')
  })

  it('closes the expanded citation panel on Escape while the toggle has focus', () => {
    const onToggleCitations = vi.fn()
    const msg = assistantMsg({
      citations: [{ entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet' }],
    })
    render(
      <MessageList
        chat={[msg]}
        {...baseProps}
        showCitations="a1"
        onToggleCitations={onToggleCitations}
      />,
    )
    const toggle = screen.getByRole('button', { name: /Used 1 local item/ })
    toggle.focus()
    // ARIA disclosure pattern: Escape on the focused toggle closes the panel.
    // The toggle stays mounted, so focus is preserved without manual handling.
    fireEvent.keyDown(toggle, { key: 'Escape' })
    expect(onToggleCitations).toHaveBeenCalledWith('a1')
    expect(toggle).toHaveFocus()
  })

  it('ignores Escape while the citation panel is closed', () => {
    const onToggleCitations = vi.fn()
    const msg = assistantMsg({
      citations: [{ entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet' }],
    })
    render(
      <MessageList
        chat={[msg]}
        {...baseProps}
        onToggleCitations={onToggleCitations}
      />,
    )
    fireEvent.keyDown(screen.getByRole('button', { name: /Used 1 local item/ }), { key: 'Escape' })
    expect(onToggleCitations).not.toHaveBeenCalled()
  })

  it('only closes the citation panel of the message receiving the Escape key', () => {
    const onToggleCitations = vi.fn()
    const msgWithCitations = assistantMsg({
      id: 'a1',
      citations: [{ entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet' }],
    })
    const otherMsg = assistantMsg({
      id: 'a2',
      content: 'Second answer',
      citations: [{ entityId: 'e2', entityName: 'Entity Two', snippet: 'Other snippet' }],
    })
    render(
      <MessageList
        chat={[msgWithCitations, otherMsg]}
        {...baseProps}
        showCitations="a1"
        onToggleCitations={onToggleCitations}
      />,
    )
    // Escape while focused inside the second (collapsed) message must not close
    // the first message's expanded panel.
    fireEvent.keyDown(screen.getAllByRole('button', { name: /Used 1 local item/ })[1], { key: 'Escape' })
    expect(onToggleCitations).not.toHaveBeenCalled()
  })
})

describe('CitationDisclosure', () => {
  const baseProps = {
    citations: [
      { entityId: 'e1', entityName: 'Entity One', snippet: 'Snippet one' },
      { entityId: 'e2', entityName: 'Entity Two', snippet: 'Snippet two' },
    ],
    reducedMotion: false,
    expanded: false,
    onToggle: vi.fn(),
    onCitationClick: vi.fn(),
  }

  it('renders the toggle with a pluralized count and collapsed state', () => {
    render(<CitationDisclosure {...baseProps} />)
    const toggle = screen.getByRole('button', { name: /Used 2 local items/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Entity One')).toBeNull()
  })

  it('uses singular wording for a single citation', () => {
    render(<CitationDisclosure {...baseProps} citations={[baseProps.citations[0]]} />)
    expect(screen.getByRole('button', { name: /Used 1 local item/ })).toBeDefined()
  })

  it('calls onToggle on click and reflects aria-expanded across states', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<CitationDisclosure {...baseProps} expanded={true} onToggle={onToggle} />)
    const toggle = screen.getByRole('button', { name: /Used 2 local items/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(<CitationDisclosure {...baseProps} expanded={false} onToggle={onToggle} />)
    expect(screen.getByRole('button', { name: /Used 2 local items/ })).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes the panel on Escape while the toggle has focus and preserves focus', () => {
    const onToggle = vi.fn()
    render(<CitationDisclosure {...baseProps} expanded={true} onToggle={onToggle} />)
    const toggle = screen.getByRole('button', { name: /Used 2 local items/ })
    toggle.focus()
    fireEvent.keyDown(toggle, { key: 'Escape' })
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveFocus()
  })

  it('ignores Escape while the panel is collapsed', () => {
    const onToggle = vi.fn()
    render(<CitationDisclosure {...baseProps} onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button', { name: /Used 2 local items/ }), { key: 'Escape' })
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('renders the citation list when expanded and opens entities on click', () => {
    const onCitationClick = vi.fn()
    render(<CitationDisclosure {...baseProps} expanded={true} onCitationClick={onCitationClick} />)
    expect(screen.getByText('Entity One')).toBeDefined()
    expect(screen.getByText('Snippet two')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /2 Entity Two/ }))
    expect(onCitationClick).toHaveBeenCalledWith('e2')
  })
})

describe('SuggestionsBar', () => {
  it('renders suggestion chips and sends the query', () => {
    const onSend = vi.fn()
    render(<SuggestionsBar onSend={onSend} />)
    expect(screen.getByText('Try:')).toBeDefined()
    fireEvent.click(screen.getAllByText('What is TRIZ useful for?')[0])
    expect(onSend).toHaveBeenCalledWith('What is the TRIZ contradiction matrix useful for?')
  })

  expectSuggestionChipContract((onSend) => render(<SuggestionsBar onSend={onSend} />))
})

describe('InputBar', () => {
  const harness = (overrides: Partial<Parameters<typeof InputBar>[0]> = {}) => {
    const props = {
      input: '',
      setInput: vi.fn(),
      chatLoading: false,
      onSend: vi.fn(),
      onClear: vi.fn(),
      canClear: false,
      inputRef: createRef<HTMLTextAreaElement>(),
      ...overrides,
    }
    return render(<InputBar {...props} />)
  }

  it('renders textarea, voice input, send and clear controls', () => {
    harness()
    expect(screen.getByPlaceholderText(/Ask about your library/)).toBeDefined()
    expect(screen.getByTestId('voice-input')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Clear chat history' })).toBeDefined()
  })

  it('send and clear buttons expose matching tooltips', () => {
    harness()
    expect(screen.getByRole('button', { name: 'Send message' })).toHaveAttribute('title', 'Send message')
    expect(screen.getByRole('button', { name: 'Clear chat history' })).toHaveAttribute('title', 'Clear chat history')
  })

  it('disables send when input is empty and clear when nothing to clear', () => {
    harness()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Clear chat history' })).toBeDisabled()
  })

  it('forwards input changes through setInput', () => {
    const setInput = vi.fn()
    harness({ setInput })
    const textarea = screen.getByPlaceholderText(/Ask about your library/)
    fireEvent.change(textarea, { target: { value: 'hello' } })
    expect(setInput).toHaveBeenCalledWith('hello')
  })

  it('sends on Enter and via the send button', () => {
    const onSend = vi.fn()
    harness({ input: 'hello', onSend })
    const textarea = screen.getByPlaceholderText(/Ask about your library/)
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    expect(onSend).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(onSend).toHaveBeenCalledTimes(2)
  })

  it('does not send on Shift+Enter', () => {
    const onSend = vi.fn()
    harness({ input: 'hello', onSend })
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask about your library/), { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('calls onClear from the clear button and forwards disabled state', () => {
    const onClear = vi.fn()
    harness({ canClear: true, onClear })
    const clearBtn = screen.getByRole('button', { name: 'Clear chat history' })
    expect(clearBtn).toBeEnabled()
    fireEvent.click(clearBtn)
    expect(onClear).toHaveBeenCalled()
  })

  it('forwards chatLoading to the controls', () => {
    harness({ chatLoading: true })
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
    expect(screen.getByPlaceholderText(/Ask about your library/)).toBeDisabled()
  })

  it('shows the local search status and shortcut hint', () => {
    harness()
    expect(screen.getByText('Local search active')).toBeDefined()
    expect(screen.getByText(/Enter to send/)).toBeDefined()
  })
})

describe('chat copy from the AI catalog (plan 264 #21)', () => {
  it('renders welcome, suggestion, input, role and citation copy from the catalog', () => {
    aiCopySentinels.active = true
    try {
      render(<WelcomePanel reducedMotion onSend={vi.fn()} />)
      expect(screen.getByText('CATALOG WELCOME TITLE')).toBeDefined()
      expect(screen.getByText('CATALOG WELCOME DESCRIPTION')).toBeDefined()
      expect(screen.getByText('CATALOG CAPABILITIES LABEL')).toBeDefined()
      expect(screen.getByText('CATALOG CAPABILITY SEARCH')).toBeDefined()
      expect(screen.getByText('CATALOG CAPABILITY SYNTHESIZE')).toBeDefined()
      expect(screen.getByText('CATALOG CAPABILITY SOURCES')).toBeDefined()
      expect(screen.getByText('CATALOG SUGGESTIONS LABEL')).toBeDefined()
      expect(screen.getByText('CATALOG SUGGESTION SUMMARY')).toBeDefined()

      render(<SuggestionsBar onSend={vi.fn()} />)
      expect(screen.getByText('CATALOG TRY:')).toBeDefined()

      render(
        <InputBar
          input=""
          setInput={vi.fn()}
          chatLoading={false}
          onSend={vi.fn()}
          onClear={vi.fn()}
          canClear={false}
          inputRef={createRef<HTMLTextAreaElement>()}
        />,
      )
      expect(screen.getByPlaceholderText('CATALOG INPUT PLACEHOLDER')).toBeDefined()
      expect(screen.getByLabelText('CATALOG CHAT MESSAGE')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG SEND MESSAGE' })).toHaveAttribute(
        'title',
        'CATALOG SEND MESSAGE',
      )
      expect(screen.getByRole('button', { name: 'CATALOG CLEAR CHAT HISTORY' })).toHaveAttribute(
        'title',
        'CATALOG CLEAR CHAT HISTORY',
      )
      expect(screen.getByText('CATALOG LOCAL SEARCH')).toBeDefined()
      expect(screen.getByText('CATALOG SHORTCUT HINT')).toBeDefined()
      expect(screen.getByText('CATALOG CLEAR')).toBeDefined()

      render(
        <MessageList
          chat={[userMsg(), assistantMsg()]}
          reducedMotion
          showCitations={null}
          onToggleCitations={vi.fn()}
          onCitationClick={vi.fn()}
        />,
      )
      expect(screen.getByText(/^CATALOG YOU:/)).toBeDefined()
      expect(screen.getByText(/^CATALOG ASSISTANT:/)).toBeDefined()

      render(
        <CitationDisclosure
          citations={[{ entityId: 'e1', entityName: 'One', snippet: 's' }]}
          reducedMotion
          expanded={false}
          onToggle={vi.fn()}
          onCitationClick={vi.fn()}
        />,
      )
      expect(screen.getByText(/CATALOG USED 1/)).toBeDefined()
    } finally {
      aiCopySentinels.active = false
    }
  })

  it('labels the typing indicator from the catalog', () => {
    aiCopySentinels.active = true
    try {
      render(<TypingIndicator reducedMotion />)
      expect(screen.getByLabelText('CATALOG TYPING ARIA')).toBeDefined()
    } finally {
      aiCopySentinels.active = false
    }
  })
})
