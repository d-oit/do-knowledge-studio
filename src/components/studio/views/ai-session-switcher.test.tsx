import '@/test/fake-idb'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { MessageSquare: Icon, Plus: Icon, Trash2: Icon, Download: Icon }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

const mockSetActiveAiSessionId = vi.fn()
let mockActiveAiSessionId: string | null = null

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: unknown) => unknown) =>
    selector({
      activeAiSessionId: mockActiveAiSessionId,
      setActiveAiSessionId: mockSetActiveAiSessionId,
    }),
}))

vi.mock('@/lib/logging/logger', () => ({
  logger: {
    child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }),
  },
}))

import { AiSessionSwitcher } from './ai-session-switcher'
import { createSession, listSessions, getSession, addTurn } from '@/lib/studio/ai-session-repository'
import {
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from '@/lib/studio/at-rest-session'

/** Resets the fake IndexedDB between tests. */
const resetDatabase = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('dks-ai-sessions')
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

describe('AiSessionSwitcher', () => {
  beforeEach(async () => {
    cleanup()
    vi.clearAllMocks()
    mockActiveAiSessionId = null
    window.localStorage.clear()
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
    await resetDatabase()
  })

  afterEach(() => {
    window.localStorage.clear()
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
  })

  it('shows ephemeral label when no sessions exist', async () => {
    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByText(/not saved/i)).toBeTruthy()
    })
  })

  it('lists saved sessions in the dropdown', async () => {
    await createSession('My research')
    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeTruthy()
    })
    const options = screen.getAllByRole('option')
    expect(options.some((o) => o.textContent?.includes('My research'))).toBe(true)
  })

  it('shows the new session button', async () => {
    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new session/i })).toBeTruthy()
    })
  })

  it('creates a session when the new button is clicked', async () => {
    const onLoadMessages = vi.fn()
    render(<AiSessionSwitcher messages={[]} onLoadMessages={onLoadMessages} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new session/i })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: /new session/i }))

    await waitFor(() => {
      expect(mockSetActiveAiSessionId).toHaveBeenCalled()
      expect(onLoadMessages).toHaveBeenCalledWith([])
    })

    const sessions = await listSessions()
    expect(sessions).toHaveLength(1)
  })

  it('shows delete button only when a session is active', async () => {
    const descriptor = await createSession('Active')
    mockActiveAiSessionId = descriptor.id

    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /delete session/i })).toBeTruthy()
    })
  })

  it('hides delete button when no session is active', async () => {
    await createSession('Inactive')
    mockActiveAiSessionId = null

    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /delete session/i })).toBeNull()
    })
  })

  it('shows confirmation dialog before deleting', async () => {
    const descriptor = await createSession('To Delete')
    mockActiveAiSessionId = descriptor.id

    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /delete session/i })).toBeTruthy()
    })

    // Click delete — should show confirmation, not delete immediately.
    fireEvent.click(screen.getByRole('button', { name: /delete session/i }))

    await waitFor(() => {
      expect(screen.getByText(/delete session\?/i)).toBeTruthy()
    })

    // Session should still exist (not yet deleted).
    const sessions = await listSessions()
    expect(sessions).toHaveLength(1)
  })

  // --- PR 3: stream-safe auto-save, export, lock/unlock ---

  it('shows the export button when a session is active (#1446 PR 3)', async () => {
    const descriptor = await createSession('Active')
    mockActiveAiSessionId = descriptor.id

    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /export session/i })).toBeTruthy()
    })
  })

  it('does not auto-save messages while a turn is streaming (#1446 PR 3)', async () => {
    const descriptor = await createSession('Streaming')
    mockActiveAiSessionId = descriptor.id
    const messages = [{ id: 'u1', role: 'user' as const, content: 'partial question' }]

    const { rerender } = render(
      <AiSessionSwitcher messages={messages} onLoadMessages={vi.fn()} isLoading />,
    )

    // Wait for the session list to load, then give the (gated) auto-save a chance.
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /switch session/i })).toBeTruthy()
    })
    await new Promise((r) => setTimeout(r, 30))
    // Mid-stream: nothing persisted yet.
    expect((await getSession(descriptor.id))?.turns).toHaveLength(0)

    // Stream settles: the auto-save now persists the transcript.
    rerender(<AiSessionSwitcher messages={messages} onLoadMessages={vi.fn()} isLoading={false} />)
    await waitFor(async () => {
      expect((await getSession(descriptor.id))?.turns.length).toBeGreaterThan(0)
    })
  })

  it('shows the locked notice and hides session controls while the workspace is locked (#1446 PR 3)', async () => {
    const descriptor = await createSession('Locked session')
    mockActiveAiSessionId = descriptor.id
    // Simulate an encrypted, locked workspace: flag on, no key in memory.
    setAtRestEncryptionEnabled(true)
    lockAtRestSession()

    render(<AiSessionSwitcher messages={[]} onLoadMessages={vi.fn()} />)

    await waitFor(() => {
      expect(screen.getByText(/workspace locked/i)).toBeTruthy()
    })
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: /export session/i })).toBeNull()
  })

  it('persists a completed turn to the active session when not streaming (#1446 PR 3)', async () => {
    const descriptor = await createSession('Saved')
    await addTurn(descriptor.id, {
      id: 't1',
      role: 'user',
      content: 'existing',
      timestamp: new Date().toISOString(),
    })
    mockActiveAiSessionId = descriptor.id
    const messages = [
      { id: 't1', role: 'user' as const, content: 'existing' },
      { id: 'u2', role: 'user' as const, content: 'new question' },
    ]

    render(<AiSessionSwitcher messages={messages} onLoadMessages={vi.fn()} isLoading={false} />)

    await waitFor(async () => {
      const session = await getSession(descriptor.id)
      expect(session?.turns.some((t) => t.content === 'new question')).toBe(true)
    })
  })

  it('auto-save persists provider attribution on completed turns (#1463 PR 3)', async () => {
    const descriptor = await createSession('Attr save')
    mockActiveAiSessionId = descriptor.id
    const replyMeta = {
      provider: 'openrouter' as const,
      requestedTarget: 'openrouter/auto',
      servingModel: 'anthropic/claude-sonnet-4',
      requestId: 'req_save',
      usage: { promptTokens: 2, completionTokens: 3, totalTokens: 5 },
      finishReason: 'stop',
    }
    const messages = [
      { id: 'u1', role: 'user' as const, content: 'question' },
      { id: 'a1', role: 'assistant' as const, content: 'answer', replyMeta },
    ]

    render(<AiSessionSwitcher messages={messages} onLoadMessages={vi.fn()} isLoading={false} />)

    // The auto-save persists the attribution-merged transcript, and a fresh
    // repository read (what a reload restores) carries the attribution intact.
    await waitFor(async () => {
      const session = await getSession(descriptor.id)
      const assistant = session?.turns.find((t) => t.role === 'assistant')
      expect(assistant?.replyMeta).toEqual(replyMeta)
    })
  })
})
