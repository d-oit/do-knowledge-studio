import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ResumeDraftsSection } from './resume-drafts-section'

const atRestState = vi.hoisted(() => ({ enabled: false }))
vi.mock('@/lib/studio/at-rest-session', () => ({
  isAtRestEncryptionEnabled: () => atRestState.enabled,
}))

const mockStartResumeDraft = vi.fn()

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ startResumeDraft: mockStartResumeDraft }),
}))

vi.mock('lucide-react', () => ({
  Clock: ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  ),
}))

/** A saved new-note draft record with all schema fields. */
const draftRecord = (overrides: Record<string, unknown>) => ({
  id: 'draft-1',
  entityId: null,
  name: '',
  content: '',
  description: '',
  type: 'note',
  sourceUrl: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
  version: 1,
  ...overrides,
})

const seedDraft = (overrides: Record<string, unknown>): void => {
  const record = draftRecord(overrides)
  localStorage.setItem(`draft:${record.id}`, JSON.stringify(record))
}

describe('ResumeDraftsSection', () => {
  beforeEach(() => {
    localStorage.clear()
    atRestState.enabled = false
    vi.clearAllMocks()
  })

  it('renders nothing when no unfinished drafts exist', () => {
    const { container } = render(<ResumeDraftsSection />)
    expect(container).toBeEmptyDOMElement()
  })

  it('lists a draft with its title, timestamp, and both row actions', () => {
    seedDraft({ id: 'draft-1', name: 'Quantum notes', content: 'body text' })
    render(<ResumeDraftsSection />)

    expect(screen.getByTestId('resume-drafts-section')).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Unfinished drafts' })).toBeDefined()
    expect(screen.getByText('Quantum notes')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Resume' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDefined()
  })

  it('shows a content preview for an untitled draft', () => {
    seedDraft({ id: 'draft-2', content: 'First line of the body' })
    render(<ResumeDraftsSection />)
    expect(screen.getByText('First line of the body')).toBeDefined()
  })

  it('orders rows by last edit, newest first', () => {
    seedDraft({ id: 'older', name: 'Older draft', updatedAt: '2026-01-01T00:00:00.000Z' })
    seedDraft({ id: 'newer', name: 'Newer draft', updatedAt: '2026-06-01T00:00:00.000Z' })
    render(<ResumeDraftsSection />)
    // The row also carries the timestamp and action labels; the draft label
    // leads the row text, so prefix order is the display order.
    const rows = screen.getAllByTestId('resume-draft-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent?.startsWith('Newer draft')).toBe(true)
    expect(rows[1]?.textContent?.startsWith('Older draft')).toBe(true)
  })

  it('hands the stored record to startResumeDraft on Resume', () => {
    seedDraft({ id: 'draft-9', name: 'Resumable', content: 'body' })
    render(<ResumeDraftsSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(mockStartResumeDraft).toHaveBeenCalledTimes(1)
    expect(mockStartResumeDraft.mock.calls[0]?.[0]).toMatchObject({
      id: 'draft-9',
      entityId: null,
      name: 'Resumable',
    })
  })

  it('discards only after confirmation, removing the record from storage', () => {
    seedDraft({ id: 'draft-3', name: 'Doomed draft' })
    render(<ResumeDraftsSection />)

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByRole('dialog')).toBeDefined()
    expect(localStorage.getItem('draft:draft-3')).toBeTruthy()

    // Cancel keeps the draft.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Doomed draft')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }))
    expect(localStorage.getItem('draft:draft-3')).toBeNull()
    expect(screen.queryByText('Doomed draft')).toBeNull()
    expect(screen.queryByTestId('resume-drafts-section')).toBeNull()
  })

  it('hides empty draft entries', () => {
    seedDraft({ id: 'blank', name: '', content: '', description: '' })
    render(<ResumeDraftsSection />)
    expect(screen.queryByTestId('resume-drafts-section')).toBeNull()
  })

  it('never lists drafts while the workspace is encrypted', () => {
    seedDraft({ id: 'stale-plaintext', name: 'Stale plaintext' })
    atRestState.enabled = true
    render(<ResumeDraftsSection />)
    expect(screen.queryByTestId('resume-drafts-section')).toBeNull()
  })

  it('skips malformed records without breaking the list', () => {
    seedDraft({ id: 'good', name: 'Readable draft' })
    localStorage.setItem('draft:broken', 'not json')
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      render(<ResumeDraftsSection />)
      expect(screen.getByText('Readable draft')).toBeDefined()
      expect(screen.queryByText('not json')).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})
