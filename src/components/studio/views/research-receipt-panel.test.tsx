import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'

vi.mock('lucide-react', () => ({
  ExternalLink: () => <span data-testid="external-icon" />,
  FileText: () => <span data-testid="file-icon" />,
  ShieldOff: () => <span data-testid="shield-icon" />,
  Trash2: () => <span data-testid="trash-icon" />,
}))
vi.mock('./download', () => ({ downloadFile: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('@/lib/logging/logger', () => ({
  logger: {
    child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
  },
}))

import { ResearchReceiptPanel } from './research-receipt-panel'
import {
  applyFetchOutcome,
  createDraftReceipt,
  markContextIncluded,
  redactResearchReceipt,
  type ResearchReceipt,
} from '@/lib/ai/research-receipt'
import { saveResearchReceipt } from '@/lib/studio/research-receipt-repository'
import { downloadFile } from './download'
import { useStudioStore } from '@/lib/studio/store'
import type { Entity } from '@/lib/studio/types'

/** One note the conversion can attach claims to. */
const NOTE: Entity = {
  id: 'note-1',
  name: 'Knowledge management',
  type: 'note',
  description: '',
  content: 'Canonical content stays local.',
  tags: [],
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  links: [],
}

/** Mixed receipt: one fetched + included source, one failed, one refused. */
const makeReceipt = (): ResearchReceipt => {
  const draft = createDraftReceipt({
    query: 'what is a knowledge studio?',
    provider: 'openrouter',
    sessionId: 'session-1',
    turnId: 'turn-1',
    urls: [
      'https://example.com/a',
      'https://example.com/missing',
      'https://example.com/blocked',
    ],
    retainExcerpts: true,
    id: 'receipt-1',
    now: '2027-01-01T00:00:00.000Z',
  })
  const settled = applyFetchOutcome(
    draft,
    [
      { url: 'https://example.com/a', title: 'A page', content: 'Body of A', success: true },
      {
        url: 'https://example.com/missing',
        title: '',
        content: '',
        success: false,
        error: 'Jina Reader error 404',
      },
      {
        url: 'https://example.com/blocked',
        title: '',
        content: '',
        success: false,
        error: 'Blocked private/reserved IP or local domain: 10.0.0.1',
      },
    ],
    '2027-01-01T00:00:01.000Z',
  )
  return markContextIncluded(
    settled,
    [{ url: 'https://example.com/a', title: 'A page', content: 'Body of A', success: true }],
    { providerDisclosed: true, now: '2027-01-01T00:00:02.000Z' },
  )
}

/** Resets the fake IndexedDB and the studio store between tests. */
const resetState = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('dks-ai-sessions')
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
  useStudioStore.setState({
    entities: [NOTE],
    claims: [],
    proposals: [],
    entityHistory: [],
    historyIndex: -1,
  })
}

/** Renders the panel with a live receipt. */
const renderPanel = (receipt: ResearchReceipt | null = makeReceipt()) =>
  render(<ResearchReceiptPanel receipt={receipt} sessionId="session-1" />)

describe('ResearchReceiptPanel', () => {
  beforeEach(async () => {
    cleanup()
    vi.clearAllMocks()
    await resetState()
  })

  afterEach(() => {
    cleanup()
  })

  it('shows the exact status of every attempted source', () => {
    renderPanel()
    expect(screen.getByText('Fetched')).toBeInTheDocument()
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.getByText('Refused by the URL guard')).toBeInTheDocument()
    expect(screen.getByText('Jina Reader error 404')).toBeInTheDocument()
  })

  it('never marks a failed or refused source as evidence in the prompt', () => {
    renderPanel()
    const failedRow = screen.getByText('Jina Reader error 404').closest('li')
    expect(failedRow).not.toBeNull()
    expect(within(failedRow as HTMLElement).queryByText('In the prompt')).toBeNull()
    expect(within(failedRow as HTMLElement).queryByText('Sent to the provider')).toBeNull()

    const fetchedRow = screen.getByText('Body of A').closest('li')
    expect(within(fetchedRow as HTMLElement).getByText('In the prompt')).toBeInTheDocument()
    expect(within(fetchedRow as HTMLElement).getByText('Sent to the provider')).toBeInTheDocument()
  })

  it('renders a safe source as a rel-protected link and an unsafe one as text', () => {
    const receipt = makeReceipt()
    const withUnsafeUrl = {
      ...receipt,
      sources: [receipt.sources[0], { ...receipt.sources[1], url: 'javascript:alert(1)' }],
    }
    renderPanel(withUnsafeUrl)
    const link = screen.getByRole('link', { name: /Open source/ })
    expect(link).toHaveAttribute('href', 'https://example.com/a')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.queryByRole('link', { name: /javascript/ })).toBeNull()
    expect(screen.getAllByText(/javascript:alert\(1\)/).length).toBeGreaterThan(0)
  })

  it('gates conversion behind an explicit preview', () => {
    renderPanel()
    expect(screen.queryByRole('button', { name: /Save as draft note/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /unverified claim proposal/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Preview conversion' }))

    expect(screen.getByText('Preview — nothing has been created yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save as draft note/ })).toBeInTheDocument()
    // Preview alone creates nothing.
    expect(useStudioStore.getState().proposals).toHaveLength(0)
  })

  it('creates pending claim proposals with source refs and no canonical data', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Preview conversion' }))
    fireEvent.click(screen.getByRole('button', { name: /unverified claim proposal/ }))

    const state = useStudioStore.getState()
    expect(state.proposals).toHaveLength(1)
    expect(state.proposals[0]).toMatchObject({
      kind: 'claim',
      status: 'pending',
      noteId: 'note-1',
      sourceRefs: [{ url: 'https://example.com/a', title: 'A page' }],
    })
    expect(state.claims).toHaveLength(0)
    expect(state.entities).toHaveLength(1)
  })

  it('offers no claim proposal without a note to attach it to', () => {
    useStudioStore.setState({ entities: [], claims: [], proposals: [] })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Preview conversion' }))

    expect(screen.getByRole('button', { name: /Create 0 unverified claim proposal/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Save as draft note/ }))
    // Only the draft-note proposal exists; no claim points at a non-entity id.
    expect(useStudioStore.getState().proposals.map((p) => p.kind)).toEqual(['entity'])
    expect(useStudioStore.getState().claims).toHaveLength(0)
  })

  it('saves a draft note as a pending entity proposal, not an entity', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Preview conversion' }))
    fireEvent.click(screen.getByRole('button', { name: /Save as draft note/ }))

    const state = useStudioStore.getState()
    expect(state.entities).toHaveLength(1)
    expect(state.proposals).toHaveLength(1)
    expect(state.proposals[0]).toMatchObject({ kind: 'entity', status: 'pending' })
  })

  it('accepts a created proposal only when the user clicks accept', async () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Preview conversion' }))
    fireEvent.click(screen.getByRole('button', { name: /unverified claim proposal/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))

    const claims = useStudioStore.getState().claims
    expect(claims).toHaveLength(1)
    expect(claims[0]).toMatchObject({ verification: 'unverified', source: 'web:example.com' })
  })

  it('exports offline without refetching and redacts on request', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    renderPanel()

    fireEvent.click(screen.getByRole('button', { name: /Export receipt as JSON/ }))
    expect(downloadFile).toHaveBeenCalledTimes(1)
    expect(fetchSpy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /Redact paths and excerpts/ }))
    await waitFor(() => {
      expect(screen.getByText('Redacted')).toBeInTheDocument()
    })
    expect(screen.queryByText('Body of A')).toBeNull()
    expect(screen.getAllByText('https://example.com/').length).toBeGreaterThan(0)

    // The redacted export carries no path or excerpt.
    fireEvent.click(screen.getByRole('button', { name: /Export receipt as Markdown/ }))
    const lastCall = vi.mocked(downloadFile).mock.calls.at(-1)
    expect(lastCall?.[1]).not.toContain('/a')
    expect(lastCall?.[1]).not.toContain('Body of A')
    vi.unstubAllGlobals()
  })

  it('shows a saved receipt after a reload when no live receipt exists', async () => {
    await saveResearchReceipt(redactResearchReceipt(makeReceipt()))
    renderPanel(null)
    await waitFor(() => {
      expect(screen.getByText('Research receipts')).toBeInTheDocument()
    })
    expect(screen.getByText('Redacted')).toBeInTheDocument()
    expect(screen.getAllByText('https://example.com/').length).toBeGreaterThan(0)
  })

  it('renders nothing when research never ran', () => {
    const { container } = renderPanel(null)
    expect(container).toBeEmptyDOMElement()
  })

  it('deletes the receipt and hides it', async () => {
    await saveResearchReceipt(makeReceipt())
    renderPanel(null)
    await waitFor(() => {
      expect(screen.getByText('Research receipts')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /Delete receipt/ }))
    await waitFor(() => {
      expect(screen.queryByText('Research receipts')).toBeNull()
    })
  })
})
