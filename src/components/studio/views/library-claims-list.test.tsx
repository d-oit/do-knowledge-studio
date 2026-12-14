import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Claim, Entity } from '@/lib/studio/types'
import { LibraryClaimsList } from './library-claims-list'

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: toastMocks }))

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    ArrowLeft: Icon,
    AlertTriangle: Icon,
    CheckCircle2: Icon,
    Circle: Icon,
    ExternalLink: Icon,
    Quote: Icon,
    Search: Icon,
    X: Icon,
  }
})

type ListState = Record<string, unknown>

/** Mutable holder the mocked store reads, so each test seeds its own session. */
const holder = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: Object.assign(
    (selector: (state: ListState) => unknown) => selector(holder.current),
    { getState: () => holder.current },
  ),
}))

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Alpha Note',
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-09-08T12:00:00',
  updatedAt: '2026-09-08T12:00:00',
  links: [],
  ...overrides,
})

const makeClaim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c1',
  entityId: 'e1',
  statement: 'Local-first keeps data under the user control',
  confidence: 0.85,
  verification: 'verified',
  ...overrides,
})

const actionMocks = vi.hoisted(() => ({
  setClaimsListQuery: vi.fn(),
  setClaimsListStatus: vi.fn(),
  setClaimsListEntityId: vi.fn(),
  exitClaimsList: vi.fn(),
  openClaimInEditor: vi.fn<() => string>(() => 'opened'),
  clearPendingClaimTarget: vi.fn(),
}))

const seedState = (overrides: ListState = {}) => {
  holder.current = {
    claims: [] as Claim[],
    entities: [] as Entity[],
    claimsListQuery: '',
    claimsListStatus: 'all',
    claimsListEntityId: null,
    claimsListScrollTop: 0,
    pendingClaimTarget: null,
    ...actionMocks,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  actionMocks.openClaimInEditor.mockReturnValue('opened')
  seedState()
})

describe('LibraryClaimsList rows', () => {
  it('renders one row per live claim, ignoring entity filters entirely', () => {
    seedState({
      claims: [
        makeClaim({ id: 'c1', statement: 'Claim one' }),
        makeClaim({ id: 'c2', statement: 'Claim two', verification: 'disputed' }),
        makeClaim({ id: 'c3', statement: 'Orphan claim', entityId: 'deleted-note' }),
      ],
      entities: [makeEntity()],
      // Stale entity-filter fields exist in the store; the claims list must
      // never read them (#1343: rows derive from the live claim corpus).
      searchQuery: 'nonexistent entity query',
      typeFilter: 'person',
      tagQuery: 'research',
      hasDescriptionOnly: true,
    })

    render(<LibraryClaimsList />)
    expect(screen.getByText(/Claim one/)).toBeDefined()
    expect(screen.getByText(/Claim two/)).toBeDefined()
    expect(screen.getByText(/Orphan claim/)).toBeDefined()
    // The badge counts rendered rows, and orphans are rows too — the count can
    // never diverge from the list.
    expect(screen.getByText('3 claims')).toBeDefined()
  })

  it('shows the owner note name, verification badge, confidence, and source', () => {
    seedState({
      claims: [makeClaim({ source: 'inkandswitch.com', confidence: 0.9 })],
      entities: [makeEntity({ name: 'Local-First Software' })],
    })

    render(<LibraryClaimsList />)
    expect(screen.getByText('Local-First Software')).toBeDefined()
    // The verification select also carries the label; the badge is among them.
    expect(screen.getAllByText('Verified').length).toBeGreaterThan(0)
    expect(screen.getByText('90%')).toBeDefined()
    expect(screen.getByText('inkandswitch.com')).toBeDefined()
  })

  it('labels a claim whose owner note no longer exists instead of crashing', () => {
    seedState({ claims: [makeClaim({ entityId: 'deleted-note' })], entities: [] })

    render(<LibraryClaimsList />)
    expect(screen.getByText(/Note deleted/)).toBeDefined()
  })
})

describe('LibraryClaimsList filters', () => {
  const twoClaims = [
    makeClaim({ id: 'c1', statement: 'Local-first wins', verification: 'verified' }),
    makeClaim({ id: 'c2', statement: 'Cloud sync is cheap', verification: 'disputed' }),
  ]

  it('narrows rows by statement text', () => {
    seedState({ claims: twoClaims, entities: [makeEntity()], claimsListQuery: 'cloud' })
    render(<LibraryClaimsList />)
    // Badge follows the rendered rows, not the corpus size.
    expect(screen.getByText('1 claim')).toBeDefined()
    expect(screen.queryByText('2 claims')).toBeNull()
    expect(screen.getByText(/Cloud sync is cheap/)).toBeDefined()
    expect(screen.queryByText(/Local-first wins/)).toBeNull()
  })

  it('narrows rows by verification state', () => {
    seedState({ claims: twoClaims, entities: [makeEntity()], claimsListStatus: 'disputed' })
    render(<LibraryClaimsList />)
    expect(screen.getByText(/Cloud sync is cheap/)).toBeDefined()
    expect(screen.queryByText(/Local-first wins/)).toBeNull()
  })

  it('scopes rows to the owner note and offers a chip to clear that scope', () => {
    seedState({
      claims: [
        ...twoClaims,
        makeClaim({ id: 'c3', statement: 'Unrelated claim', entityId: 'e9' }),
      ],
      entities: [makeEntity(), makeEntity({ id: 'e9', name: 'Other Note' })],
      claimsListEntityId: 'e9',
    })
    render(<LibraryClaimsList />)

    expect(screen.getByText(/Unrelated claim/)).toBeDefined()
    expect(screen.queryByText(/Local-first wins/)).toBeNull()
    expect(screen.getByText('Note: Other Note')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Clear note filter' }))
    expect(actionMocks.setClaimsListEntityId).toHaveBeenCalledWith(null)
  })

  it('offers a distinct no-match state that clears every claims filter', () => {
    seedState({ claims: twoClaims, entities: [makeEntity()], claimsListQuery: 'zzz' })
    render(<LibraryClaimsList />)

    expect(screen.getByText('No claims match')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Clear claim filters' }))
    expect(actionMocks.setClaimsListQuery).toHaveBeenCalledWith('')
    expect(actionMocks.setClaimsListStatus).toHaveBeenCalledWith('all')
    expect(actionMocks.setClaimsListEntityId).toHaveBeenCalledWith(null)
  })

  it('shows the no-claims empty state only for a corpus without claims', () => {
    seedState({ claims: [], entities: [] })
    render(<LibraryClaimsList />)
    expect(screen.getByText('No claims yet')).toBeDefined()
    expect(screen.queryByText('No claims match')).toBeNull()
  })
})

describe('LibraryClaimsList navigation', () => {
  it('opens the exact claim in the editor when a row is clicked', () => {
    seedState({
      claims: [makeClaim({ id: 'c7' })],
      entities: [makeEntity()],
    })
    render(<LibraryClaimsList />)
    fireEvent.click(screen.getByRole('button', { name: /Local-first keeps/ }))
    expect(actionMocks.openClaimInEditor).toHaveBeenCalledWith('c7')
  })

  it('toasts usefully when the owner note of a clicked row is gone', () => {
    seedState({
      claims: [makeClaim({ entityId: 'deleted-note' })],
      entities: [],
    })
    actionMocks.openClaimInEditor.mockReturnValue('orphan')
    render(<LibraryClaimsList />)
    fireEvent.click(screen.getByRole('button', { name: /Local-first keeps/ }))

    expect(toastMocks.error).toHaveBeenCalledWith("This claim's note was deleted, so it can't be opened")
  })

  it('exits back to entity browsing', () => {
    seedState({ claims: [makeClaim()], entities: [makeEntity()] })
    render(<LibraryClaimsList />)
    fireEvent.click(screen.getByRole('button', { name: 'All entities' }))
    expect(actionMocks.exitClaimsList).toHaveBeenCalledOnce()
  })
})

describe('LibraryClaimsList handoff', () => {
  it('acts on a pending claim target exactly once on mount', () => {
    seedState({ claims: [makeClaim()], entities: [makeEntity()], pendingClaimTarget: 'c1' })
    const { unmount } = render(<LibraryClaimsList />)
    expect(actionMocks.openClaimInEditor).toHaveBeenCalledWith('c1')

    // Returning via Back remounts the list; the target was consumed by the
    // claims panel, so the handoff must not re-fire.
    unmount()
    seedState({ claims: [makeClaim()], entities: [makeEntity()], pendingClaimTarget: null })
    render(<LibraryClaimsList />)
    expect(actionMocks.openClaimInEditor).toHaveBeenCalledOnce()
  })

  it('toasts and clears the target when the handed-off claim is gone', () => {
    seedState({ claims: [], entities: [], pendingClaimTarget: 'gone' })
    actionMocks.openClaimInEditor.mockReturnValue('missing')
    render(<LibraryClaimsList />)

    expect(toastMocks.error).toHaveBeenCalledWith('That claim no longer exists')
    expect(actionMocks.clearPendingClaimTarget).toHaveBeenCalledOnce()
    // The user stays on the list instead of landing in a blank editor.
    expect(screen.getByText('No claims yet')).toBeDefined()
  })

  it('toasts and clears the target when the handed-off claim lost its owner', () => {
    seedState({ claims: [], entities: [], pendingClaimTarget: 'c1' })
    actionMocks.openClaimInEditor.mockReturnValue('orphan')
    render(<LibraryClaimsList />)

    expect(toastMocks.error).toHaveBeenCalledWith("This claim's note was deleted, so it can't be opened")
    expect(actionMocks.clearPendingClaimTarget).toHaveBeenCalledOnce()
  })
})
