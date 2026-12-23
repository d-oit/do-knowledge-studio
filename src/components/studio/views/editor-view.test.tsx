import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'

const editorContentSentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/editor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/editor')>()
  const overrides: Record<string, string> = {
    'editor.content.loading': 'CATALOG EDITOR LOADING',
    'editor.content.placeholder': 'CATALOG EDITOR PLACEHOLDER',
    'editor.content.ariaLabel': 'CATALOG EDITOR CONTENT',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (editorContentSentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined) ?? actual.translate(key as never, ...args),
  }
})
import type { Entity } from '@/lib/studio/types'
import { buildMentionToken } from '@/lib/editor/mention'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    AlertTriangle: Icon,
    RotateCcw: Icon,
    History: Icon,
    Save: Icon,
    X: Icon,
    Plus: Icon,
    ExternalLink: Icon,
    Tag: Icon,
    AtSign: Icon,
    Bold: Icon,
    Italic: Icon,
    Heading1: Icon,
    Heading2: Icon,
    List: Icon,
    ListOrdered: Icon,
    Quote: Icon,
    Code: Icon,
    Link2: Icon,
    ChevronDown: Icon,
    Mic: Icon,
    Inbox: Icon,
    Sparkles: Icon,
    Square: Icon,
    LayoutTemplate: Icon,
  }
})

vi.mock('react-markdown', () => ({
  default: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div>,
}))

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})

vi.mock('@/lib/editor', () => ({
  CURRENT_DRAFT_VERSION: 1,
  applyBold: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'bold', selection: s.range })),
  applyItalic: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'italic', selection: s.range })),
  applyHeading: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'heading', selection: s.range })),
  applyBulletList: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'bullet', selection: s.range })),
  applyOrderedList: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'ordered', selection: s.range })),
  applyQuote: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'quote', selection: s.range })),
  applyInlineCode: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'code', selection: s.range })),
  applyLink: vi.fn((_c: string, s: { range: { start: number; end: number } }) => ({ text: 'link', selection: s.range })),
  generateDraftId: vi.fn(() => 'draft-test-id'),
  saveDraft: vi.fn(() => ({ status: 'written' })),
  loadDraft: vi.fn(() => null),
  removeDraft: vi.fn(),
}))

vi.mock('./synthesis-inbox-panel', () => ({
  SynthesisInboxPanel: () => <div data-testid="synthesis-inbox" />,
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('./editor-toolbar', () => ({
  EditorToolbar: () => <div data-testid="editor-toolbar" />,
}))

vi.mock('../remote-cursors', () => ({
  CursorTracker: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('./editor-claims-panel', () => ({
  ClaimsPanel: () => <div data-testid="claims-panel" />,
}))

vi.mock('./type-selector', () => ({
  TypeSelector: () => <div data-testid="type-selector" />,
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const mockCommitEntities = vi.fn()
const mockSaveEntity = vi.fn()
const mockFinishEditing = vi.fn()
const mockNavigateToView = vi.fn()
const mockStartEdit = vi.fn()
const mockAddClaim = vi.fn()
const mockUpdateClaim = vi.fn()
const mockDeleteClaim = vi.fn()
const mockClearPendingEntityName = vi.fn()

const mockEntities: Entity[] = [
  {
    id: 'ent-1',
    name: 'Test Entity',
    type: 'concept' as const,
    description: 'A test concept',
    content: '# Hello',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
  {
    id: 'ent-2',
    name: 'Alice Entity',
    type: 'person' as const,
    description: 'Mention target',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
  {
    id: 'ent-3',
    name: 'Bob Entity',
    type: 'note' as const,
    description: 'Second mention target',
    content: '',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    links: [],
  },
]

let currentEntities = mockEntities
let currentEditingEntityId: string | null = null
/** Title handed over by a create command, as the palette does. */
let currentPendingEntityName: string | null = null

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: currentEntities,
      editingEntityId: currentEditingEntityId,
      pendingEntityName: currentPendingEntityName,
      clearPendingEntityName: mockClearPendingEntityName,
      commitEntities: mockCommitEntities,
      saveEntity: mockSaveEntity,
      startEdit: mockStartEdit,
      finishEditing: mockFinishEditing,
      navigateToView: mockNavigateToView,
      claims: [],
      addClaim: mockAddClaim,
      updateClaim: mockUpdateClaim,
      deleteClaim: mockDeleteClaim,
    }),
}))

import { EditorView } from './editor-view'

describe('EditorView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentEntities = mockEntities
    currentEditingEntityId = null
    currentPendingEntityName = null
  })

  it('renders editor container with name input', () => {
    render(<EditorView />)
    expect(screen.getByPlaceholderText('Entity name…')).toBeDefined()
  })

  it('pre-fills the title from a pending name and consumes the handoff', () => {
    currentPendingEntityName = 'Quantum notes'
    render(<EditorView />)

    expect(screen.getByPlaceholderText('Entity name…')).toHaveValue('Quantum notes')
    expect(mockClearPendingEntityName).toHaveBeenCalledTimes(1)
  })

  it('leaves the title blank when no pending name was handed over', () => {
    render(<EditorView />)

    expect(screen.getByPlaceholderText('Entity name…')).toHaveValue('')
    expect(mockClearPendingEntityName).not.toHaveBeenCalled()
  })

  it('renders description textarea', () => {
    render(<EditorView />)
    expect(screen.getByPlaceholderText(/A short description/)).toBeDefined()
  })

  it('renders editor toolbar', () => {
    render(<EditorView />)
    expect(screen.getByTestId('editor-toolbar')).toBeDefined()
  })

  it('renders content textarea in edit mode', () => {
    render(<EditorView />)
    expect(screen.getByLabelText('Editor content')).toBeDefined()
  })

  it('renders edit mode toggle buttons', () => {
    render(<EditorView />)
    expect(screen.getByText('Edit')).toBeDefined()
    expect(screen.getByText('Preview')).toBeDefined()
    expect(screen.getByText('Split')).toBeDefined()
  })

  it('shows save button with correct label for new entity', () => {
    render(<EditorView />)
    expect(screen.getByText('Save to library')).toBeDefined()
  })

  it('shows commit button when editing existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    expect(screen.getByText('Commit changes')).toBeDefined()
  })

  it('shows discard button when editing existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    expect(screen.getByText('Discard changes')).toBeDefined()
  })

  it('shows word and char count in status bar', () => {
    render(<EditorView />)
    expect(screen.getByText(/words/)).toBeDefined()
    expect(screen.getByText(/chars/)).toBeDefined()
  })

  it('keeps the word and char counters outside every live region (#856)', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    const statusRegion = screen.getByRole('status')
    expect(statusRegion).toHaveAttribute('aria-live', 'polite')
    // The counters must not live inside the status region, or a screen reader
    // re-reads "N words · M characters" on every keystroke.
    expect(statusRegion.textContent).not.toMatch(/words|chars/)
    expect(screen.getByText(/\d+ words$/).closest('[aria-live]')).toBeNull()
    expect(screen.getByText(/\d+ chars$/).closest('[aria-live]')).toBeNull()
  })

  it('does not touch the status live region on every keystroke (#856)', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    const statusRegion = screen.getByRole('status')
    const contentArea = screen.getByLabelText('Editor content')

    fireEvent.change(contentArea, { target: { value: 'First edit' } })
    const afterFirstEdit = statusRegion.textContent
    expect(screen.getByText('2 words')).toBeDefined()

    fireEvent.change(contentArea, { target: { value: 'First edit plus more' } })
    expect(screen.getByText('4 words')).toBeDefined()
    // Counters moved; the announced status did not.
    expect(statusRegion.textContent).toBe(afterFirstEdit)
  })

  it('shows type selector', () => {
    render(<EditorView />)
    expect(screen.getByTestId('type-selector')).toBeDefined()
  })

  it('renders claims panel when editing existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    expect(screen.getByTestId('claims-panel')).toBeDefined()
  })

  it('does not render claims panel for new entity', () => {
    currentEditingEntityId = null
    render(<EditorView />)
    expect(screen.queryByTestId('claims-panel')).toBeNull()
  })
})

describe('EditorView @mention linking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentEntities = mockEntities
    currentEditingEntityId = 'ent-1'
  })

  const openPicker = async (text = 'Hello @Ali', caret = text.length) => {
    render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.change(textarea, { target: { value: text, selectionStart: caret, selectionEnd: caret } })
    await screen.findByRole('listbox', { name: 'Mention an entity' })
    return textarea
  }

  it('opens the mention listbox on @ and filters case-insensitively by name', async () => {
    const textarea = await openPicker('Hello @ali', 10)
    expect(textarea).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('option', { name: 'Alice Entity (Person)' })).toBeDefined()
    // 'Bob Entity' does not match the query, and the editing entity is excluded.
    expect(screen.queryByRole('option', { name: 'Bob Entity (Note)' })).toBeNull()
    expect(screen.queryByRole('option', { name: /Test Entity/ })).toBeNull()
  })

  it('shows an initial list for a bare @', async () => {
    await openPicker('Hello @', 7)
    expect(screen.getAllByRole('option')).toHaveLength(2)
  })

  it('inserts the mention token on option click', async () => {
    const textarea = await openPicker()
    fireEvent.click(screen.getByRole('option', { name: 'Alice Entity (Person)' }))
    expect(textarea).toHaveValue(`Hello ${buildMentionToken('ent-2', 'Alice Entity')}`)
    // Picker closes after insertion.
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('moves the highlight with Arrow keys and inserts with Enter', async () => {
    const textarea = await openPicker('Hello @', 7)
    fireEvent.keyDown(textarea, { key: 'ArrowDown' })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    // Empty query + one ArrowDown on a 2-item list wraps... no: ArrowDown once → item 1.
    expect(textarea).toHaveValue(`Hello ${buildMentionToken('ent-3', 'Bob Entity')}`)
  })

  it('closes on Escape and reopens only for a NEW @ context', async () => {
    const textarea = await openPicker('Hello @Ali', 10)
    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    // Continuing the same trigger stays closed…
    fireEvent.change(textarea, { target: { value: 'Hello @Alic', selectionStart: 11, selectionEnd: 11 } })
    expect(screen.queryByRole('listbox')).toBeNull()
    // …a new @ reopens.
    fireEvent.change(textarea, { target: { value: 'Hello @Alic @', selectionStart: 13, selectionEnd: 13 } })
    await screen.findByRole('listbox', { name: 'Mention an entity' })
  })

  it('derives mention links and writes reciprocal backlinks on save', () => {
        render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    const value = `See ${buildMentionToken('ent-2', 'Alice Entity')}`
    fireEvent.change(textarea, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
    fireEvent.click(screen.getByText('Commit changes'))

    const batch = mockCommitEntities.mock.calls[0][0]
    const saved = batch[0]
    expect(saved.id).toBe('ent-1')
    expect(saved.links).toContainEqual({ targetId: 'ent-2', relation: 'mentions' })

    // Reciprocal backlink committed in the same batch (single history
    // snapshot) so one Undo restores the whole operation.
    expect(batch).toHaveLength(2)
    const backlinked = batch[1]
    expect(backlinked.id).toBe('ent-2')
    expect(backlinked.links).toContainEqual({ targetId: 'ent-1', relation: 'mentioned-in' })
    // The editor stays open after a save — with or without mentions (#1335).
    expect(mockFinishEditing).not.toHaveBeenCalled()
    expect(mockNavigateToView).not.toHaveBeenCalled()
    expect(mockStartEdit).not.toHaveBeenCalled()
  })

  it('binds a new note to its committed id so a second save does not duplicate it', () => {
    currentEditingEntityId = null
    render(<EditorView />)
    fireEvent.change(screen.getByPlaceholderText('Entity name…'), { target: { value: 'Fresh Note' } })
    fireEvent.click(screen.getByText('Save to library'))

    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    const createdId = mockCommitEntities.mock.calls[0][0][0].id
    expect(mockStartEdit).toHaveBeenCalledWith(createdId)

    fireEvent.click(screen.getByText('Save to library'))
    expect(mockCommitEntities).toHaveBeenCalledTimes(2)
    expect(mockCommitEntities.mock.calls[1][0][0].id).toBe(createdId)
  })

  it('binds a created note with mentions to the editor instead of navigating away', () => {
    currentEditingEntityId = null
    render(<EditorView />)
    fireEvent.change(screen.getByPlaceholderText('Entity name…'), { target: { value: 'Mention Note' } })
    const textarea = screen.getByLabelText('Editor content')
    const value = `See ${buildMentionToken('ent-2', 'Alice Entity')}`
    fireEvent.change(textarea, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
    fireEvent.click(screen.getByText('Save to library'))

    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    expect(mockStartEdit).toHaveBeenCalledWith(mockCommitEntities.mock.calls[0][0][0].id)
    expect(mockFinishEditing).not.toHaveBeenCalled()
    expect(mockNavigateToView).not.toHaveBeenCalled()
  })

  it('does not write a mention link when the token text was removed before saving', () => {
        render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.change(textarea, { target: { value: 'Mentions were removed', selectionStart: 21, selectionEnd: 21 } })
    fireEvent.click(screen.getByText('Commit changes'))

    const batch = mockCommitEntities.mock.calls[0][0]
    expect(batch[0].links.filter((l: { relation: string }) => l.relation === 'mentions')).toHaveLength(0)
    // No targets mentioned → single-entity batch, no navigation.
    expect(batch).toHaveLength(1)
    expect(mockNavigateToView).not.toHaveBeenCalled()
  })

  it('opens the picker on [[ and inserts the token on option click', async () => {
    const textarea = await openPicker('Hello [[Ali', 11)
    expect(textarea).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('option', { name: 'Alice Entity (Person)' }))
    expect(textarea).toHaveValue(`Hello ${buildMentionToken('ent-2', 'Alice Entity')}`)
  })

  it('offers a create row for an unmatched [[ query and mints a stub on Enter', async () => {
    const textarea = await openPicker('Hello [[Zed', 11)
    const createOption = screen.getByRole('option', { name: 'Create new entity "Zed"' })
    expect(createOption).toBeDefined()
    fireEvent.click(createOption)
    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    const stub = mockCommitEntities.mock.calls[0][0][0]
    expect(stub.name).toBe('Zed')
    // Stub inherits the editor's current entity type (ent-1 is a concept).
    expect(stub.type).toBe('concept')
    expect(textarea).toHaveValue(`Hello ${buildMentionToken(stub.id, 'Zed')}`)
  })

  it('converts a typed [[Name]] to a token and links it on save', () => {
    render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    const value = 'See [[Alice Entity]] today'
    fireEvent.change(textarea, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
    fireEvent.click(screen.getByText('Commit changes'))

    const batch = mockCommitEntities.mock.calls[0][0]
    const saved = batch[0]
    expect(saved.links).toContainEqual({ targetId: 'ent-2', relation: 'mentions' })
    expect(saved.content).toContain(buildMentionToken('ent-2', 'Alice Entity'))
  })

  it('offers to refresh visible link text on rename and links keep working either way', () => {
    currentEntities = mockEntities.map((e) =>
      e.id === 'ent-2'
        ? { ...e, content: `See ${buildMentionToken('ent-1', 'Test Entity')}` }
        : e,
    )
    render(<EditorView />)
    fireEvent.change(screen.getByPlaceholderText('Entity name…'), { target: { value: 'Renamed Entity' } })
    fireEvent.click(screen.getByText('Commit changes'))

    // Offer appears; nothing committed yet.
    expect(screen.getByText('Update link text?')).toBeDefined()
    expect(mockCommitEntities).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Update link text'))
    const batch = mockCommitEntities.mock.calls[0][0]
    const updated = batch.find((e: Entity) => e.id === 'ent-2')
    expect(updated.content).toContain(buildMentionToken('ent-1', 'Renamed Entity'))
    // Id-based links survive the rename.
    expect(updated.content).toContain('dks://entity/ent-1')
  })

  it('revokes stale backlinks when a previously mentioned entity is no longer mentioned', () => {
    currentEntities = mockEntities.map((e) =>
      e.id === 'ent-2'
        ? { ...e, links: [{ targetId: 'ent-1', relation: 'mentioned-in' as const }] }
        : e,
    )
        render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.change(textarea, { target: { value: 'No mentions now', selectionStart: 15, selectionEnd: 15 } })
    fireEvent.click(screen.getByText('Commit changes'))

    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    const batch = mockCommitEntities.mock.calls[0][0]
    expect(batch).toHaveLength(2)
    const updated = batch[1]
    expect(updated.id).toBe('ent-2')
    expect(updated.links).toEqual([])
  })

  it('reads editor content labels and placeholder from the editor catalog (plan 264 #21)', () => {
    editorContentSentinels.active = true
    try {
      render(<EditorView />)
      expect(screen.getByLabelText('CATALOG EDITOR CONTENT')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG EDITOR PLACEHOLDER')).toBeDefined()
    } finally {
      editorContentSentinels.active = false
    }
  })
})
