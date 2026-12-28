import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor, cleanup } from '@testing-library/react'
import { useState } from 'react'

vi.mock('@/lib/logging/logger', () => ({
  logger: {
    child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
  },
}))

import { useAiSessionDraft } from './use-ai-session-draft'
import {
  createSession,
  getDraft,
  saveDraft,
} from '@/lib/studio/ai-session-repository'
import {
  installAtRestSessionKey,
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from '@/lib/studio/at-rest-session'
import { createAtRestSalt } from '@/lib/studio/at-rest-crypto'

/** Small debounce so tests stay fast; production uses DRAFT_SAVE_DEBOUNCE_MS. */
const TEST_DEBOUNCE_MS = 10

/** Resets the fake IndexedDB between tests. */
const resetDatabase = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('dks-ai-sessions')
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

/** Renders the draft hook around a real composer state container. */
const setup = (initialSessionId: string | null) =>
  renderHook(
    ({ sessionId }: { sessionId: string | null }) => {
      const [input, setInput] = useState('')
      useAiSessionDraft({ sessionId, input, setInput, debounceMs: TEST_DEBOUNCE_MS })
      return { input, setInput }
    },
    { initialProps: { sessionId: initialSessionId } },
  )

describe('useAiSessionDraft', () => {
  beforeEach(async () => {
    cleanup()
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

  it('persists the composer draft after the debounce', async () => {
    const session = await createSession('A')
    const hook = setup(session.id)

    act(() => {
      hook.result.current.setInput('half-typed question')
    })

    await waitFor(async () => {
      expect((await getDraft(session.id))?.content).toBe('half-typed question')
    })
  })

  it('does not persist anything when there is no active session', async () => {
    const session = await createSession('A')
    const hook = setup(null)

    act(() => {
      hook.result.current.setInput('ghost text')
    })
    // Let any debounce elapse.
    await new Promise((r) => setTimeout(r, 5 * TEST_DEBOUNCE_MS))

    expect(await getDraft(session.id)).toBeNull()
    expect(hook.result.current.input).toBe('ghost text')
  })

  it('loads a session draft on mount when a session is already active', async () => {
    const session = await createSession('A')
    await saveDraft(session.id, 'restored draft')

    const hook = setup(session.id)

    await waitFor(() => {
      expect(hook.result.current.input).toBe('restored draft')
    })
  })

  it('saves the outgoing session input when switching mid-compose', async () => {
    const first = await createSession('First')
    const second = await createSession('Second')
    const hook = setup(first.id)

    act(() => {
      hook.result.current.setInput('typing in first')
    })
    // Switch before the debounce elapses: the outgoing text must still be saved.
    hook.rerender({ sessionId: second.id })

    await waitFor(async () => {
      expect((await getDraft(first.id))?.content).toBe('typing in first')
    })
  })

  it('restores the draft when switching back to a session', async () => {
    const session = await createSession('A')
    const hook = setup(session.id)

    act(() => {
      hook.result.current.setInput('draft A')
    })
    await waitFor(async () => {
      expect((await getDraft(session.id))?.content).toBe('draft A')
    })

    // Switch to ephemeral, then back.
    hook.rerender({ sessionId: null })
    await waitFor(() => {
      expect(hook.result.current.input).toBe('')
    })
    hook.rerender({ sessionId: session.id })

    await waitFor(() => {
      expect(hook.result.current.input).toBe('draft A')
    })
  })

  it('clears the stored draft when the composer is cleared (send)', async () => {
    const session = await createSession('A')
    const hook = setup(session.id)

    act(() => {
      hook.result.current.setInput('a question')
    })
    await waitFor(async () => {
      expect((await getDraft(session.id))?.content).toBe('a question')
    })

    act(() => {
      hook.result.current.setInput('')
    })

    await waitFor(async () => {
      expect(await getDraft(session.id)).toBeNull()
    })
  })

  it('increments the draft revision across saves', async () => {
    const session = await createSession('A')
    const hook = setup(session.id)

    act(() => {
      hook.result.current.setInput('v1')
    })
    await waitFor(async () => {
      expect((await getDraft(session.id))?.revision).toBe(1)
    })

    act(() => {
      hook.result.current.setInput('v2')
    })
    await waitFor(async () => {
      const draft = await getDraft(session.id)
      expect(draft?.content).toBe('v2')
      expect(draft?.revision).toBe(2)
    })
  })

  it('skips loading a draft while the workspace is locked, then restores on unlock', async () => {
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    const salt = createAtRestSalt()
    installAtRestSessionKey(key, salt)
    setAtRestEncryptionEnabled(true)
    const session = await createSession('Locked')
    await saveDraft(session.id, 'secret draft')

    // Lock the workspace, then mount against the active session.
    lockAtRestSession()
    const hook = setup(session.id)
    await new Promise((r) => setTimeout(r, 5 * TEST_DEBOUNCE_MS))
    // The encrypted draft could not be read, so the composer stays empty.
    expect(hook.result.current.input).toBe('')

    // Re-unlock with the same key and re-enter the session: the draft returns.
    installAtRestSessionKey(key, salt)
    hook.rerender({ sessionId: null })
    hook.rerender({ sessionId: session.id })
    await waitFor(() => {
      expect(hook.result.current.input).toBe('secret draft')
    })
  })
})
