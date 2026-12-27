import '@/test/fake-idb'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { MessageSquare: Icon, Plus: Icon, Trash2: Icon }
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
import { createSession, listSessions } from '@/lib/studio/ai-session-repository'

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
    await resetDatabase()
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
})
