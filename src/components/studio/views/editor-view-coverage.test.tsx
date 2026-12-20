import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import type { ReactNode } from 'react'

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
    Check: Icon,
    History: Icon,
    Save: Icon,
    X: Icon,
    Plus: Icon,
    ExternalLink: Icon,
    Tag: Icon,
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
    LayoutTemplate: Icon,
    Square: Icon,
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
  EditorToolbar: ({ showAdvanced, onToggleAdvanced, onFormat, onVoiceTranscript }: { showAdvanced?: boolean; onToggleAdvanced?: () => void; onFormat?: (cmd: string) => void; onVoiceTranscript?: (text: string) => void }) => (
    <div data-testid="editor-toolbar">
      <button data-testid="toggle-advanced" onClick={() => onToggleAdvanced?.()} aria-expanded={showAdvanced}>Advanced</button>
      <button data-testid="fmt-bold" onClick={() => onFormat?.('bold')}>Bold</button>
      <button data-testid="fmt-italic" onClick={() => onFormat?.('italic')}>Italic</button>
      <button data-testid="fmt-link" onClick={() => onFormat?.('link')}>Link</button>
      <button data-testid="fmt-h1" onClick={() => onFormat?.('h1')}>H1</button>
      <button data-testid="fmt-h2" onClick={() => onFormat?.('h2')}>H2</button>
      <button data-testid="fmt-bullet" onClick={() => onFormat?.('bullet')}>Bullet</button>
      <button data-testid="fmt-ordered" onClick={() => onFormat?.('ordered')}>Ordered</button>
      <button data-testid="fmt-quote" onClick={() => onFormat?.('quote')}>Quote</button>
      <button data-testid="fmt-code" onClick={() => onFormat?.('inlineCode')}>Code</button>
      <button data-testid="voice" onClick={() => onVoiceTranscript?.('transcribed text')}>Voice</button>
    </div>
  ),
}))

vi.mock('../remote-cursors', () => ({
  CursorTracker: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('./editor-claims-panel', () => ({
  ClaimsPanel: () => <div data-testid="claims-panel" />,
}))

vi.mock('./type-selector', () => ({
  TypeSelector: ({ onSelect, onToggleMenu, showMenu }: { onSelect?: (t: string) => void; onToggleMenu?: () => void; showMenu?: boolean }) => (
    <div data-testid="type-selector">
      {showMenu && <div data-testid="type-menu">Type Menu</div>}
      <button data-testid="toggle-type-menu" onClick={() => onToggleMenu?.()}>Toggle Type</button>
      <button data-testid="select-type-note" onClick={() => onSelect?.('note')}>Note</button>
      <button data-testid="select-type-concept" onClick={() => onSelect?.('concept')}>Concept</button>
    </div>
  ),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const mockCommitEntities = vi.fn()
const mockFinishEditing = vi.fn()
const mockAddClaim = vi.fn()
const mockUpdateClaim = vi.fn()
const mockDeleteClaim = vi.fn()

const mockEntities = [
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
]

let currentEntities = mockEntities
let currentEditingEntityId: string | null = null

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: currentEntities,
      editingEntityId: currentEditingEntityId,
      commitEntities: mockCommitEntities,
      startEdit: vi.fn(),
      finishEditing: mockFinishEditing,
      claims: [],
      addClaim: mockAddClaim,
      updateClaim: mockUpdateClaim,
      deleteClaim: mockDeleteClaim,
    }),
}))

import { EditorView } from './editor-view'
import { EditorStatusBar } from '../editor-hooks'
import type { Entity } from '@/lib/studio/types'
import * as editor from '@/lib/editor'

describe('EditorView branch coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentEntities = mockEntities
    currentEditingEntityId = null
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-0000-0000-000000000001')
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renders without errors', () => {
    render(<EditorView />)
    expect(screen.getByPlaceholderText('Entity name…')).toBeDefined()
  })

  it('hides source URL section by default', () => {
    render(<EditorView />)
    expect(screen.queryByLabelText('Source URL')).toBeNull()
  })

  it('groups advanced metadata under a descriptive heading', () => {
    render(<EditorView />)
    fireEvent.click(screen.getByTestId('toggle-advanced'))
    expect(screen.getByText('Metadata & source')).toBeDefined()
    expect(screen.getByText(/Optional context that helps you find and revisit this note later/)).toBeDefined()
  })

  it('adds a tag when add tag button is clicked', () => {
    render(<EditorView />)
    const input = screen.getByRole('textbox', { name: 'Add tag' })
    fireEvent.change(input, { target: { value: 'newtag' } })
    const addBtn = screen.getByRole('button', { name: 'Add tag' })
    fireEvent.click(addBtn)
    expect(screen.getByText('#newtag')).toBeDefined()
  })

  it('adds a tag when Enter is pressed in tag input', () => {
    render(<EditorView />)
    const input = screen.getByRole('textbox', { name: 'Add tag' })
    fireEvent.change(input, { target: { value: 'entertag' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('#entertag')).toBeDefined()
  })

  it('removes a tag when remove button is clicked', () => {
    render(<EditorView />)
    const input = screen.getByRole('textbox', { name: 'Add tag' })
    fireEvent.change(input, { target: { value: 'removeme' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('#removeme')).toBeDefined()
    const removeBtn = screen.getByRole('button', { name: 'Remove tag removeme' })
    fireEvent.click(removeBtn)
    expect(screen.queryByText('#removeme')).toBeNull()
  })

  it('trims hash prefix from tag name', () => {
    render(<EditorView />)
    const input = screen.getByRole('textbox', { name: 'Add tag' })
    fireEvent.change(input, { target: { value: '#hashtag' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('#hashtag')).toBeDefined()
  })

  it('does not add duplicate tags', () => {
    render(<EditorView />)
    const input = screen.getByRole('textbox', { name: 'Add tag' })
    fireEvent.change(input, { target: { value: 'dupe' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.change(input, { target: { value: 'dupe' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    // Only one instance
    const tags = screen.getAllByText('#dupe')
    expect(tags.length).toBe(1)
  })

  it('disables save button when name is empty', () => {
    render(<EditorView />)
    const saveBtn = screen.getByText('Save to library')
    expect(saveBtn).toBeDisabled()
  })

  it('saves a new entity', () => {
    render(<EditorView />)
    const nameInput = screen.getByPlaceholderText('Entity name…')
    fireEvent.change(nameInput, { target: { value: 'New Entity' } })
    const saveBtn = screen.getByText('Save to library')
    fireEvent.click(saveBtn)
    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    expect(mockCommitEntities).toHaveBeenCalledWith([
      expect.objectContaining({ id: '00000000-0000-0000-0000-000000000001', name: 'New Entity' }),
    ])
  })

  it('discards changes when discard is clicked for existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    const discardBtn = screen.getByText('Discard changes')
    fireEvent.click(discardBtn)
    const dialog = screen.getByRole('dialog', { name: 'Discard changes?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    expect(mockFinishEditing).toHaveBeenCalled()
  })

  it('asks for confirmation before discarding and keeps the draft until confirmed', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    fireEvent.click(screen.getByText('Discard changes'))
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeDefined()
    expect(mockFinishEditing).not.toHaveBeenCalled()
    expect(editor.removeDraft).not.toHaveBeenCalled()
    expect(screen.getByText('Discard changes')).toBeDefined()
  })

  it('keeps the draft when the discard confirmation is cancelled', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    fireEvent.click(screen.getByText('Discard changes'))
    const dialog = screen.getByRole('dialog', { name: 'Discard changes?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mockFinishEditing).not.toHaveBeenCalled()
    expect(editor.removeDraft).not.toHaveBeenCalled()
    expect(screen.getByText('Discard changes')).toBeDefined()
  })

  it('applies bold formatting via toolbar button', () => {
    render(<EditorView />)
    const boldBtn = screen.getByTestId('fmt-bold')
    fireEvent.click(boldBtn)
    expect(editor.applyBold).toHaveBeenCalled()
  })

  it('applies italic formatting via toolbar button', () => {
    render(<EditorView />)
    const italicBtn = screen.getByTestId('fmt-italic')
    fireEvent.click(italicBtn)
    expect(editor.applyItalic).toHaveBeenCalled()
  })

  it('applies link formatting via toolbar button', () => {
    render(<EditorView />)
    const linkBtn = screen.getByTestId('fmt-link')
    fireEvent.click(linkBtn)
    expect(editor.applyLink).toHaveBeenCalled()
  })

  it('shows commit and discard buttons when editing existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    expect(screen.getByText('Commit changes')).toBeDefined()
    expect(screen.getByText('Discard changes')).toBeDefined()
  })

  it('shows save button for new entity', () => {
    render(<EditorView />)
    expect(screen.getByText('Save to library')).toBeDefined()
  })

  it('shows "Unsaved changes" indicator when content is dirty', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    const contentArea = screen.getByLabelText('Editor content')
    fireEvent.change(contentArea, { target: { value: 'Changed content' } })
    expect(screen.getByText('Unsaved changes')).toBeDefined()
  })

  it('shows "Draft saved" only once a typed change settles through the debounce window', () => {
    currentEditingEntityId = 'ent-1'
    vi.useFakeTimers()
    try {
      render(<EditorView />)
      expect(screen.queryByText('Draft saved')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(600)
      })
      // Pristine: opening a note writes nothing, so nothing claims a saved draft.
      expect(screen.queryByText('Draft saved')).toBeNull()
      fireEvent.change(screen.getByLabelText('Editor content'), { target: { value: 'Changed content' } })
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByText('Draft saved')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(499)
      })
      expect(screen.getByText('Draft saved')).toBeDefined()
      expect(screen.getByText('Unsaved changes')).toBeDefined()
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })

  it('does not show claims panel when creating new entity', () => {
    currentEditingEntityId = null
    render(<EditorView />)
    expect(screen.queryByTestId('claims-panel')).toBeNull()
  })

  it('shows claims panel when editing existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    expect(screen.getByTestId('claims-panel')).toBeDefined()
  })

  it('commits and removes draft on save of existing entity', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    const saveBtn = screen.getByText('Commit changes')
    fireEvent.click(saveBtn)
    expect(mockCommitEntities).toHaveBeenCalledTimes(1)
    expect(editor.removeDraft).toHaveBeenCalled()
  })

  it('removes draft on discard', () => {
    currentEditingEntityId = 'ent-1'
    render(<EditorView />)
    const discardBtn = screen.getByText('Discard changes')
    fireEvent.click(discardBtn)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(editor.removeDraft).toHaveBeenCalled()
  })

  it('shows type menu when type selector toggle is clicked', () => {
    render(<EditorView />)
    const toggleBtn = screen.getByTestId('toggle-type-menu')
    fireEvent.click(toggleBtn)
    expect(screen.getByTestId('type-menu')).toBeDefined()
  })

  it('switches type when type is selected from menu', () => {
    render(<EditorView />)
    const toggleBtn = screen.getByTestId('toggle-type-menu')
    fireEvent.click(toggleBtn)
    const noteBtn = screen.getByTestId('select-type-note')
    fireEvent.click(noteBtn)
    // After selecting, type menu closes
    expect(screen.queryByTestId('type-menu')).toBeNull()
  })

  it('shows add tag button when tag input has text', () => {
    render(<EditorView />)
    // Initially no Add tag button (input only)
    expect(screen.queryByRole('button', { name: 'Add tag' })).toBeNull()
    const input = screen.getByRole('textbox', { name: 'Add tag' })
    fireEvent.change(input, { target: { value: 'test' } })
    // Now the + button should appear
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeDefined()
  })

  // Keyboard shortcuts — fire from the content textarea to pass the handler's target guard
  it('handles Ctrl+B keyboard shortcut for bold', () => {
    render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.keyDown(textarea, { key: 'b', ctrlKey: true })
    expect(editor.applyBold).toHaveBeenCalled()
  })

  it('handles Ctrl+I keyboard shortcut for italic', () => {
    render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.keyDown(textarea, { key: 'i', ctrlKey: true })
    expect(editor.applyItalic).toHaveBeenCalled()
  })

  it('handles Ctrl+K keyboard shortcut for link', () => {
    render(<EditorView />)
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.keyDown(textarea, { key: 'k', ctrlKey: true })
    expect(editor.applyLink).toHaveBeenCalled()
  })

  it('handles Ctrl+S keyboard shortcut for save', () => {
    render(<EditorView />)
    const nameInput = screen.getByPlaceholderText('Entity name…')
    fireEvent.change(nameInput, { target: { value: 'Saved Entity' } })
    const textarea = screen.getByLabelText('Editor content')
    fireEvent.keyDown(textarea, { key: 's', ctrlKey: true })
    expect(mockCommitEntities).toHaveBeenCalled()
  })
})

describe('EditorStatusBar data-loss visibility', () => {
  const baseProps = (overrides: Partial<Parameters<typeof EditorStatusBar>[0]> = {}) => ({
    wordCount: 12,
    charCount: 64,
    isDirty: false,
    draftStatus: null,
    editing: mockEntities[0] as Entity,
    onDiscard: vi.fn(),
    onSave: vi.fn(),
    nameValid: true,
    ...overrides,
  })

  it('renders session-only as a warning chip with the full sentence for screen readers', () => {
    render(<EditorStatusBar {...baseProps({ draftStatus: 'session-only' })} />)
    const chip = screen.getByTitle('Session only — drafts are not persisted while the workspace is encrypted')
    expect(within(chip).getByText('Session only')).toBeDefined()
    // The full sentence stays accessible to assistive tech inside the chip.
    expect(screen.getByText('Session only — drafts are not persisted while the workspace is encrypted', { selector: '.sr-only' })).toBeDefined()
  })

  it('renders a draft error with a Retry action that invokes onRetry', () => {
    const onRetry = vi.fn()
    render(<EditorStatusBar {...baseProps({ draftStatus: 'error', onRetry })} />)
    expect(screen.getByText('Could not save draft')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Retry draft save' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('omits the Retry action when no onRetry handler is wired', () => {
    render(<EditorStatusBar {...baseProps({ draftStatus: 'error' })} />)
    expect(screen.queryByRole('button', { name: 'Retry draft save' })).toBeNull()
  })

  it('does not claim a save when a dirty edit is undone back to the stored state', () => {
    // Going dirty→clean by editing back to the baseline saves nothing: the
    // beat must be tied to a commit, not to field equality (plan 264 #15).
    const props = baseProps()
    const { rerender } = render(<EditorStatusBar {...props} isDirty />)
    rerender(<EditorStatusBar {...props} isDirty={false} />)
    expect(screen.queryByText('Saved to library')).toBeNull()
  })

  it('shows the saved beat when a commit is reported', () => {
    vi.useFakeTimers()
    try {
      const props = baseProps()
      const { rerender } = render(<EditorStatusBar {...props} isDirty saveSignal={0} />)
      rerender(<EditorStatusBar {...props} isDirty={false} saveSignal={1} />)
      expect(screen.getByText('Saved to library')).toBeDefined()
      act(() => {
        vi.advanceTimersByTime(2600)
      })
      expect(screen.queryByText('Saved to library')).toBeNull()
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })

  it('never shows the saved beat on a pristine mount', () => {
    vi.useFakeTimers()
    try {
      render(<EditorStatusBar {...baseProps()} />)
      act(() => {
        vi.advanceTimersByTime(2600)
      })
      expect(screen.queryByText('Saved to library')).toBeNull()
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })
})
