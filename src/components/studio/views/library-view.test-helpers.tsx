import type { ReactNode } from 'react'
import type * as SharedPrimitives from '../ui/shared-primitives'
import type { AnyEntityType, Entity } from '@/lib/studio/types'
import { vi } from 'vitest'

export const libraryCopySentinels = { active: false }
vi.mock('@/lib/i18n/messages/library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/library')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'library.typeFilter.label': 'CATALOG FILTER BY TYPE',
    'library.footer.showingCapped': (visible: string, total: string) =>
      `CATALOG SHOWING ${visible} OF ${total}`,
    'library.footer.showingCount': (count: string) => `CATALOG SHOWING ${count}`,
    'library.footer.showAll': (total: string) => `CATALOG SHOW ALL ${total}`,
    'library.footer.showFewer': 'CATALOG SHOW FEWER',
    'library.searchPlaceholder': 'CATALOG SEARCH PLACEHOLDER',
    'library.searchAriaLabel': 'CATALOG SEARCH ARIA',
    'library.clearSearch': 'CATALOG CLEAR SEARCH',
    'library.viewMode.label': 'CATALOG VIEW MODE',
    'library.viewMode.grid': 'CATALOG GRID VIEW',
    'library.viewMode.list': 'CATALOG LIST VIEW',
    'library.action.new': 'CATALOG NEW',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = libraryCopySentinels.active
        ? Object.entries(overrides).find(([k]) => k === key)?.[1]
        : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

vi.mock('framer-motion', () => ({
  motion: {
    button: ({ children, initial: _i, animate: _a, transition: _t, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <button {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)}>{children}</button>
    ),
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
    FileText: Icon,
    Lightbulb: Icon,
    User: Icon,
    FolderKanban: Icon,
    Shapes: Icon,
    LayoutGrid: Icon,
    List: Icon,
    ArrowUpDown: Icon,
    ArrowUp: Icon,
    ArrowDown: Icon,
    Plus: Icon,
    Clock: Icon,
    Search: Icon,
    X: Icon,
    Wifi: Icon,
    WifiOff: Icon,
    Copy: Icon,
    Check: Icon,
    RefreshCw: Icon,
    Trash2: Icon,
    History: Icon,
    Loader2: Icon,
    QrCode: Icon,
    Camera: Icon,
    Radio: Icon,
    Users: Icon,
    SlidersHorizontal: Icon,
    Tag: Icon,
    ChevronDown: Icon,
    Bookmark: Icon,
    BookmarkPlus: Icon,
    Pencil: Icon,
    CheckIcon: Icon,
    Sparkles: Icon,
    ListChecks: Icon,
    Undo2: Icon,
  }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => false,
}))

vi.mock('../ui/shared-primitives', async () => {
  // Keep the real view chrome so the library empty states render their actions.
  const actual = await vi.importActual<typeof SharedPrimitives>('../ui/shared-primitives')
  return {
    ...actual,
    ToggleButtonGroup: ({ children, label }: { children?: ReactNode; label?: string }) => (
      <div data-testid="toggle-group" role="group" aria-label={label}>{children}</div>
    ),
  }
})

export const mockSetTypeFilter = vi.fn()
export const mockSetSortBy = vi.fn()
export const mockSetSortDir = vi.fn()
export const mockStartEdit = vi.fn()
export const mockStartNew = vi.fn()
export const mockSetSearchQuery = vi.fn()
export const mockSetSemanticSearchEnabled = vi.fn()
export const mockSetTagQuery = vi.fn()
export const mockSetHasDescriptionOnly = vi.fn()
export const mockSetViewMode = vi.fn()
export const mockSetShowAll = vi.fn()
export const mockAddPropertyPredicate = vi.fn()
export const mockRemovePropertyPredicate = vi.fn()
export const mockClearPropertyPredicates = vi.fn()
export const mockSetPropertyPredicates = vi.fn()
export const mockAddSavedSearch = vi.fn()
export const mockRenameSavedSearch = vi.fn()
export const mockRemoveSavedSearch = vi.fn()
export const mockSetBulkSelectionActive = vi.fn()
export const mockToggleBulkSelectedId = vi.fn()
export const mockSetBulkSelectedIds = vi.fn()
export const mockClearBulkSelection = vi.fn()
export const mockApplyBulkTagChange = vi.fn()
export const mockUndo = vi.fn()

export const mockEntities = [
  {
    id: 'ent-1',
    name: 'Alpha Concept',
    type: 'concept' as const,
    description: 'First concept',
    content: '',
    tags: ['alpha'],
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-06-15T00:00:00Z',
    links: [],
  },
  {
    id: 'ent-2',
    name: 'Beta Note',
    type: 'note' as const,
    description: 'A note',
    content: '',
    tags: ['beta', 'gamma'],
    createdAt: '2025-02-01T00:00:00Z',
    updatedAt: '2025-07-01T00:00:00Z',
    links: [],
  },
]

export const libraryViewState = {
  currentTypeFilter: 'all' as AnyEntityType | 'all',
  currentCustomTypes: [] as { id: string; label: string; tone: string; fields: { id: string; label: string; kind: string }[] }[],
  currentSortBy: 'updated',
  currentSortDir: 'asc',
  currentSearchQuery: '',
  currentRightPanelOpen: false,
  currentSemanticSearchEnabled: false,
  currentTagQuery: '',
  currentHasDescriptionOnly: false,
  currentPropertyPredicates: [] as { field: string; op: string; value?: string; valueTo?: string }[],
  currentDroppedPropertyPredicateFields: [] as string[],
  currentViewMode: 'grid',
  currentShowAll: false,
  currentClaims: [] as unknown[],
  currentSavedSearches: [] as unknown[],
  currentEntities: mockEntities as Entity[],
  filteredEntities: mockEntities as Entity[],
  bulkSelectionActive: false,
  bulkSelectedIds: new Set<string>() as ReadonlySet<string>,
  bulkUndoAvailable: false,
}

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      entities: libraryViewState.currentEntities,
      typeFilter: libraryViewState.currentTypeFilter,
      setTypeFilter: mockSetTypeFilter,
      customEntityTypes: libraryViewState.currentCustomTypes,
      sortBy: libraryViewState.currentSortBy,
      setSortBy: mockSetSortBy,
      sortDir: libraryViewState.currentSortDir,
      setSortDir: mockSetSortDir,
      tagQuery: libraryViewState.currentTagQuery,
      setTagQuery: mockSetTagQuery,
      hasDescriptionOnly: libraryViewState.currentHasDescriptionOnly,
      setHasDescriptionOnly: mockSetHasDescriptionOnly,
      propertyPredicates: libraryViewState.currentPropertyPredicates,
      setPropertyPredicates: mockSetPropertyPredicates,
      addPropertyPredicate: mockAddPropertyPredicate,
      removePropertyPredicate: mockRemovePropertyPredicate,
      clearPropertyPredicates: mockClearPropertyPredicates,
      droppedPropertyPredicateFields: libraryViewState.currentDroppedPropertyPredicateFields,
      viewMode: libraryViewState.currentViewMode,
      setViewMode: mockSetViewMode,
      showAll: libraryViewState.currentShowAll,
      setShowAll: mockSetShowAll,
      startEdit: mockStartEdit,
      startNew: mockStartNew,
      searchQuery: libraryViewState.currentSearchQuery,
      setSearchQuery: mockSetSearchQuery,
      rightPanelOpen: libraryViewState.currentRightPanelOpen,
      semanticSearchEnabled: libraryViewState.currentSemanticSearchEnabled,
      setSemanticSearchEnabled: mockSetSemanticSearchEnabled,
      claims: libraryViewState.currentClaims,
      savedSearches: libraryViewState.currentSavedSearches,
      bulkSelectionActive: libraryViewState.bulkSelectionActive,
      bulkSelectedIds: libraryViewState.bulkSelectedIds,
      bulkUndoAvailable: libraryViewState.bulkUndoAvailable,
      undo: mockUndo,
      setBulkSelectionActive: mockSetBulkSelectionActive,
      toggleBulkSelectedId: mockToggleBulkSelectedId,
      setBulkSelectedIds: mockSetBulkSelectedIds,
      clearBulkSelection: mockClearBulkSelection,
      applyBulkTagChange: mockApplyBulkTagChange,
      addSavedSearch: mockAddSavedSearch,
      renameSavedSearch: mockRenameSavedSearch,
      removeSavedSearch: mockRemoveSavedSearch,
    }),
  useFilteredEntities: () => libraryViewState.filteredEntities,
}))

const { mockSearchSemantic } = vi.hoisted(() => ({
  mockSearchSemantic: vi.fn<
    (
      entities: unknown,
      claims: unknown,
      query: string,
      limit?: number,
      signal?: AbortSignal,
      filter?: (doc: { id: string; type: 'entity' | 'claim'; entityType?: string }) => boolean,
    ) => Promise<unknown>
  >(),
}))

vi.mock('@/lib/search/search-worker-client', () => ({
  searchSemantic: mockSearchSemantic,
}))
export const getMockSearchSemantic = () => mockSearchSemantic

export const resetLibraryViewMocks = () => {
  vi.clearAllMocks()
  mockApplyBulkTagChange.mockReturnValue({ changedCount: 0, missingCount: 0, skippedCount: 0 })
  libraryViewState.currentEntities = mockEntities
  libraryViewState.filteredEntities = mockEntities
  libraryViewState.currentTypeFilter = 'all'
  libraryViewState.currentCustomTypes = []
  libraryViewState.currentSortBy = 'updated'
  libraryViewState.currentSortDir = 'asc'
  libraryViewState.currentSearchQuery = ''
  libraryViewState.currentRightPanelOpen = false
  libraryViewState.currentSemanticSearchEnabled = false
  libraryViewState.currentTagQuery = ''
  libraryViewState.currentHasDescriptionOnly = false
  libraryViewState.currentPropertyPredicates = []
  libraryViewState.currentDroppedPropertyPredicateFields = []
  libraryViewState.currentViewMode = 'grid'
  libraryViewState.currentShowAll = false
  libraryViewState.currentSavedSearches = []
  libraryViewState.bulkSelectionActive = false
  libraryViewState.bulkSelectedIds = new Set()
  libraryViewState.bulkUndoAvailable = false
}

export const SEMANTIC_DEBOUNCE_PROBE_MS = 400
