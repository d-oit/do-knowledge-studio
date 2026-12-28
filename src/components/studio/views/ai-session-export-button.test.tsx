import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

vi.mock('lucide-react', () => ({
  Download: () => <span data-testid="download-icon" />,
}))
vi.mock('./download', () => ({ downloadFile: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/logging/logger', () => ({
  logger: {
    child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
  },
}))

import { AiSessionExportButton } from './ai-session-export-button'
import { createSession, addTurn } from '@/lib/studio/ai-session-repository'
import { downloadFile } from './download'
import { toast } from 'sonner'
import {
  installAtRestSessionKey,
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from '@/lib/studio/at-rest-session'
import { createAtRestSalt } from '@/lib/studio/at-rest-crypto'

/** Resets the fake IndexedDB between tests. */
const resetDatabase = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('dks-ai-sessions')
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

/** Creates a session with one turn and returns its ID. */
const makeSessionWithTurn = async (): Promise<string> => {
  const descriptor = await createSession('Export me')
  await addTurn(descriptor.id, {
    id: 't1',
    role: 'user',
    content: 'hello world',
    timestamp: new Date().toISOString(),
  })
  return descriptor.id
}

describe('AiSessionExportButton', () => {
  beforeEach(async () => {
    cleanup()
    vi.clearAllMocks()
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

  it('renders a format selector and an export button', () => {
    render(<AiSessionExportButton sessionId="s1" />)
    expect(screen.getByRole('combobox', { name: /export format/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /export session/i })).toBeTruthy()
  })

  it('exports Markdown by default', async () => {
    const sessionId = await makeSessionWithTurn()
    render(<AiSessionExportButton sessionId={sessionId} />)

    fireEvent.click(screen.getByRole('button', { name: /export session/i }))

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalled()
    })
    const [filename, content, mimeType] = vi.mocked(downloadFile).mock.calls[0]!
    expect(filename).toMatch(/\.md$/)
    expect(mimeType).toBe('text/markdown')
    expect(content).toContain('# Export me')
    expect(content).toContain('hello world')
    expect(toast.success).toHaveBeenCalled()
  })

  it('exports JSON when the format is changed', async () => {
    const sessionId = await makeSessionWithTurn()
    render(<AiSessionExportButton sessionId={sessionId} />)

    fireEvent.change(screen.getByRole('combobox', { name: /export format/i }), {
      target: { value: 'json' },
    })
    fireEvent.click(screen.getByRole('button', { name: /export session/i }))

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalled()
    })
    const [filename, content, mimeType] = vi.mocked(downloadFile).mock.calls[0]!
    expect(filename).toMatch(/\.json$/)
    expect(mimeType).toBe('application/json')
    expect(() => JSON.parse(content)).not.toThrow()
  })

  it('surfaces the locked message and does not download while the workspace is locked', async () => {
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)
    const sessionId = await makeSessionWithTurn()

    // Lock the workspace: the encrypted body can no longer be read.
    lockAtRestSession()

    render(<AiSessionExportButton sessionId={sessionId} />)
    fireEvent.click(screen.getByRole('button', { name: /export session/i }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled()
    })
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('does not download for a missing session', async () => {
    render(<AiSessionExportButton sessionId="nonexistent" />)
    fireEvent.click(screen.getByRole('button', { name: /export session/i }))

    await new Promise((r) => setTimeout(r, 30))
    expect(downloadFile).not.toHaveBeenCalled()
  })
})
