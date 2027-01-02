import { describe, expect, it, vi } from 'vitest'
import { SYNC_SCOPE_SCHEMA_VERSION, type SyncScope } from 'dks-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeClaim, makeEntity, resetStore } from '@/lib/studio/test-helpers'
import { useStudioStore } from '@/lib/studio/store'
import { buildSyncBundle } from '@/lib/sync/file-bundle'
import { SyncFilePanel } from './sync-file-panel'

const mocks = vi.hoisted(() => ({
  downloadFile: vi.fn(),
}))

vi.mock('./download', () => ({
  downloadFile: mocks.downloadFile,
}))

/** Seeds a two-entity corpus whose second entity must stay home, plus a scope. */
const seedScopedCorpus = (scope: SyncScope): void => {
  resetStore()
  useStudioStore.setState({
    entities: [
      makeEntity({ id: 'e-shared', name: 'Shared note' }),
      makeEntity({ id: 'e-private', name: 'Private note' }),
    ],
    claims: [
      makeClaim({ id: 'c-shared', entityId: 'e-shared' }),
      makeClaim({ id: 'c-private', entityId: 'e-private' }),
    ],
  })
  useStudioStore.getState().setSyncScope(scope)
}

const renderPanel = (activeRoomId = 'room-alpha') => {
  const onConflicts = vi.fn()
  const onEvent = vi.fn()
  render(
    <SyncFilePanel
      activeRoomId={activeRoomId}
      onConflicts={onConflicts}
      onEvent={onEvent}
    />,
  )
  return { onConflicts, onEvent }
}

describe('SyncFilePanel', () => {
  it('exports the current corpus as a bundle file', async () => {
    resetStore()
    mocks.downloadFile.mockClear()
    const { onEvent } = renderPanel()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /export bundle/i }))
    })

    await waitFor(() => {
      expect(mocks.downloadFile).toHaveBeenCalledTimes(1)
    })
    const [name, text, mime] = mocks.downloadFile.mock.calls[0] as [string, string, string]
    expect(name).toMatch(/^dks-sync-room-alpha-\d{4}-\d{2}-\d{2}\.dksb$/)
    expect(mime).toBe('application/json')
    const parsed = JSON.parse(text) as { format: string; roomId: string; encrypted: boolean }
    expect(parsed.format).toBe('dks-sync-bundle')
    expect(parsed.roomId).toBe('room-alpha')
    expect(parsed.encrypted).toBe(false)
    expect(onEvent).toHaveBeenCalledWith('sync', expect.stringContaining('Exported'))
  })

  it('merges an imported bundle into the store', async () => {
    resetStore()
    const incoming = makeEntity({ id: 'e-imported', name: 'Imported note' })
    const incomingClaim = makeClaim({ id: 'c-imported', entityId: 'e-imported' })
    const text = await buildSyncBundle({
      roomId: 'room-alpha',
      entities: [incoming],
      claims: [incomingClaim],
    })
    const { onConflicts, onEvent } = renderPanel()

    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([text], 'bundle.dksb', { type: 'application/json' })
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } })
    })

    await waitFor(() => {
      expect(useStudioStore.getState().entities.some((e) => e.id === 'e-imported')).toBe(true)
    })
    expect(useStudioStore.getState().claims.some((c) => c.id === 'c-imported')).toBe(true)
    expect(onConflicts).toHaveBeenCalledWith([])
    expect(onEvent).toHaveBeenCalledWith('sync', expect.stringContaining('Merged'))
  })

  it('reports a wrong passphrase without touching the store', async () => {
    resetStore()
    const before = useStudioStore.getState().entities.length
    const text = await buildSyncBundle({
      roomId: 'room-alpha',
      entities: [makeEntity({ id: 'e-secret' })],
      claims: [],
      password: 'correct horse',
    })
    const { onEvent } = renderPanel()

    const passwordInput = screen.getByLabelText(/passphrase/i)
    fireEvent.change(passwordInput, { target: { value: 'wrong horse' } })

    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([text], 'bundle.dksb', { type: 'application/json' })
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } })
    })

    await waitFor(() => {
      expect(onEvent).toHaveBeenCalledWith('error', expect.stringContaining('decrypt'))
    })
    expect(useStudioStore.getState().entities).toHaveLength(before)
  })

  it('exports only the records the active scope shares', async () => {
    mocks.downloadFile.mockClear()
    seedScopedCorpus({
      schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
      mode: 'selected',
      entityIds: ['e-shared'],
    })
    const { onEvent } = renderPanel()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /export bundle/i }))
    })
    await waitFor(() => {
      expect(mocks.downloadFile).toHaveBeenCalledTimes(1)
    })

    const text = mocks.downloadFile.mock.calls[0]?.[1] as string
    const parsed = JSON.parse(text) as {
      entities: { id: string }[]
      claims: { id: string }[]
    }
    expect(parsed.entities.map((entity) => entity.id)).toEqual(['e-shared'])
    expect(parsed.claims.map((claim) => claim.id)).toEqual(['c-shared'])
    // The out-of-scope name must not appear anywhere in the shared bytes, not
    // merely be absent from a parsed list.
    expect(text).not.toContain('Private note')
    expect(onEvent).toHaveBeenCalledWith('sync', expect.stringContaining('Exported'))
  })

  it('shows how many records the scope shares and withholds', () => {
    seedScopedCorpus({
      schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
      mode: 'selected',
      entityIds: ['e-shared'],
    })
    renderPanel()

    expect(screen.getByTestId('sync-file-scope-summary')).toHaveTextContent(
      'carries 1 of 2 entities and 1 claims',
    )
    expect(screen.getByText(/1 entities and 1 claims are excluded/)).toBeInTheDocument()
  })

  it('refuses to export a bundle while the scope is local only', async () => {
    mocks.downloadFile.mockClear()
    seedScopedCorpus({
      schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
      mode: 'local-only',
      entityIds: [],
    })
    const { onEvent } = renderPanel()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /export bundle/i }))
    })

    await waitFor(() => {
      expect(onEvent).toHaveBeenCalledWith('error', expect.stringContaining('local only'))
    })
    expect(mocks.downloadFile).not.toHaveBeenCalled()
  })

  it('names an empty library instead of blaming the scope in Everything mode', async () => {
    mocks.downloadFile.mockClear()
    // Everything is active and the library is genuinely empty: "switch to
    // Everything" would be advice the user has already followed.
    seedScopedCorpus({ schemaVersion: SYNC_SCOPE_SCHEMA_VERSION, mode: 'all', entityIds: [] })
    useStudioStore.setState({ entities: [], claims: [] })
    const { onEvent } = renderPanel()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /export bundle/i }))
    })

    await waitFor(() => {
      expect(onEvent).toHaveBeenCalledWith('error', expect.stringContaining('no records yet'))
    })
    expect(onEvent).not.toHaveBeenCalledWith('error', expect.stringContaining('selects no records'))
    expect(mocks.downloadFile).not.toHaveBeenCalled()
  })

  it('refuses to export when a narrowed scope selects nothing', async () => {
    mocks.downloadFile.mockClear()
    seedScopedCorpus({
      schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
      mode: 'selected',
      entityIds: ['e-does-not-exist'],
    })
    const { onEvent } = renderPanel()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /export bundle/i }))
    })

    await waitFor(() => {
      expect(onEvent).toHaveBeenCalledWith('error', expect.stringContaining('selects no records'))
    })
    expect(mocks.downloadFile).not.toHaveBeenCalled()
  })
})
