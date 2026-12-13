/**
 * Storage write-failure banner tests (Issue #1326).
 *
 * After one failed save the banner must appear and stay until a verified write
 * clears the status, with retry and export actions reachable.
 */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

import { StorageStatusBanner } from './storage-status-banner'
import {
  getCanonicalStorageStatus,
  persistCanonicalEnvelope,
  resetCanonicalStorageForTests,
} from '@/lib/studio/canonical-storage'
import { useStudioStore } from '@/lib/studio/store'

const envelope = () => ({
  state: { entities: [], claims: [], graph: null, mindMap: null, links: null, tags: null },
  version: 1,
})

describe('StorageStatusBanner', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.clear()
    await resetCanonicalStorageForTests()
    useStudioStore.setState({ currentView: 'home' })
  })

  it('renders nothing while writes are healthy', async () => {
    render(<StorageStatusBanner />)
    await act(async () => {
      await persistCanonicalEnvelope(envelope())
    })
    expect(screen.queryByTestId('storage-write-failed-banner')).toBeNull()
  })

  it('appears on a failed write and clears after a verified one', async () => {
    render(<StorageStatusBanner />)

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await act(async () => {
      await persistCanonicalEnvelope(envelope())
    })
    put.mockRestore()

    expect(screen.getByTestId('storage-write-failed-banner')).toBeDefined()
    expect(getCanonicalStorageStatus().mode).toBe('write-failed')
    expect(screen.getByText(/Reason: QuotaExceededError/)).toBeDefined()

    // A verified write clears the banner through the subscription.
    await act(async () => {
      await persistCanonicalEnvelope(envelope())
    })
    await waitFor(() => {
      expect(screen.queryByTestId('storage-write-failed-banner')).toBeNull()
    })
  })

  it('retries the latest envelope and keeps the banner when the retry fails', async () => {
    render(<StorageStatusBanner />)

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await act(async () => {
      await persistCanonicalEnvelope(envelope())
    })

    fireEvent.click(screen.getByRole('button', { name: 'Retry saving' }))
    await waitFor(() => {
      // The failed retry keeps the banner up; the button settles back once
      // the retry's result is handled.
      expect(screen.getByRole('button', { name: 'Retry saving' })).toBeDefined()
    })

    put.mockRestore()
    fireEvent.click(screen.getByRole('button', { name: 'Retry saving' }))
    await waitFor(() => {
      expect(screen.queryByTestId('storage-write-failed-banner')).toBeNull()
    })
  })

  it('navigates to the export view from the banner action', async () => {
    render(<StorageStatusBanner />)

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await act(async () => {
      await persistCanonicalEnvelope(envelope())
    })
    put.mockRestore()

    fireEvent.click(screen.getByRole('button', { name: 'Export a backup' }))

    expect(useStudioStore.getState().currentView).toBe('export')
  })
})
