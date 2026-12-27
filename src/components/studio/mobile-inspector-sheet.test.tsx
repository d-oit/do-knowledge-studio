import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    PanelTopOpen: Icon,
    X: Icon,
    ArrowRight: Icon,
    ArrowLeft: Icon,
    Sparkles: Icon,
  }
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

const mockSelectEntity = vi.fn()
const mockStartEdit = vi.fn()
const mockDeleteEntity = vi.fn()
const mockCommitEntities = vi.fn()

let selectedEntityId: string | null = null

const mockEntities = [
  {
    id: 'ent-1',
    name: 'Test Entity',
    type: 'concept' as const,
    description: 'A test concept',
    content: '',
    tags: ['test'],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
]

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: unknown) => unknown) =>
    selector({
      entities: mockEntities,
      selectedEntityId,
      selectEntity: mockSelectEntity,
      startEdit: mockStartEdit,
      deleteEntity: mockDeleteEntity,
      commitEntities: mockCommitEntities,
    }),
}))

vi.mock('@/lib/a11y/announcer', () => ({
  useAnnouncer: () => vi.fn(),
}))

vi.mock('@/lib/studio/entity-types', () => ({
  getEntityTypeMeta: () => ({ label: 'Concept', dot: 'bg-blue-500' }),
}))

vi.mock('@/lib/studio/graph-index', () => ({
  buildEntityIndex: (entities: Array<{ id: string }>) =>
    new Map(entities.map((e) => [e.id, e])),
}))

vi.mock('@/lib/studio/related-entities', () => ({
  findRelatedEntities: () => [],
}))

vi.mock('@/lib/editor/wikilinks', () => ({
  findUnlinkedMentions: () => [],
  linkFirstUnlinkedOccurrence: () => null,
}))

vi.mock('@/lib/editor/mention', () => ({
  applyMentionBacklinks: () => [],
  extractMentionLinks: () => ({ mentionLinks: [], mentions: [] }),
  mergeMentionLinks: (links: unknown) => links,
}))

import { MobileInspectorSheet } from './mobile-inspector-sheet'

describe('MobileInspectorSheet', () => {
  beforeEach(() => {
    cleanup()
    vi.clearAllMocks()
    selectedEntityId = null
  })

  it('renders nothing when no entity is selected', () => {
    selectedEntityId = null
    const { container } = render(<MobileInspectorSheet />)
    expect(container.querySelector('button')).toBeNull()
  })

  it('renders the Inspect trigger when an entity is selected', () => {
    selectedEntityId = 'ent-1'
    render(<MobileInspectorSheet />)
    expect(screen.getByRole('button', { name: /inspect/i })).toBeTruthy()
  })

  it('trigger has wide:hidden class (visible only below desktop breakpoint)', () => {
    selectedEntityId = 'ent-1'
    render(<MobileInspectorSheet />)
    const trigger = screen.getByRole('button', { name: /inspect/i })
    expect(trigger.className).toContain('wide:hidden')
  })

  it('opens the bottom sheet when the trigger is clicked', () => {
    selectedEntityId = 'ent-1'
    render(<MobileInspectorSheet />)

    // Sheet is not open initially — no dialog.
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /inspect/i }))

    // Sheet opens as a dialog.
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('sheet shows the inspector title and entity name', () => {
    selectedEntityId = 'ent-1'
    render(<MobileInspectorSheet />)
    fireEvent.click(screen.getByRole('button', { name: /inspect/i }))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Inspector')
    expect(dialog.textContent).toContain('Test Entity')
  })

  it('closes the sheet via the close button', () => {
    selectedEntityId = 'ent-1'
    render(<MobileInspectorSheet />)
    fireEvent.click(screen.getByRole('button', { name: /inspect/i }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /close panel/i }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sheet contains Edit and Delete action buttons', () => {
    selectedEntityId = 'ent-1'
    render(<MobileInspectorSheet />)
    fireEvent.click(screen.getByRole('button', { name: /inspect/i }))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Edit')
    expect(dialog.textContent).toContain('Delete')
  })
})
