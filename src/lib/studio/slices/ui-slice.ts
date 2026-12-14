/**
 * Navigation, library controls, and panel visibility (Plan 157 Phase 3).
 *
 * None of this is undoable — history covers the corpus, not the chrome. Some
 * of it IS persisted: `currentView`, `typeFilter`, `sortBy`, `sortDir`,
 * `tagQuery`, `hasDescriptionOnly`, `viewMode`, `showAll`, and
 * `rightPanelOpen` are in PERSISTED_KEYS, so a reload restores the user's
 * filters, layout, and panel state. What `partializePersistedState` drops is
 * the genuinely ephemeral set (searchQuery, selection, mobile drawer), so
 * typing a query never serializes the corpus.
 */
import type { ViewId, AnyEntityType } from '../types'
import type { StudioState } from '../store-types'
import type { StudioSlice } from './slice-types'

/** Keys owned by the navigation, controls, and panel slice. */
export type UiSlice = Pick<
  StudioState,
  | 'setView'
  | 'commandOpen'
  | 'setCommandOpen'
  | 'selectedEntityId'
  | 'shortcutsOpen'
  | 'setShortcutsOpen'
  | 'editingEntityId'
  | 'searchQuery'
  | 'setSearchQuery'
  | 'typeFilter'
  | 'setTypeFilter'
  | 'semanticSearchEnabled'
  | 'setSemanticSearchEnabled'
  | 'sortBy'
  | 'setSortBy'
  | 'sortDir'
  | 'setSortDir'
  | 'tagQuery'
  | 'setTagQuery'
  | 'hasDescriptionOnly'
  | 'setHasDescriptionOnly'
  | 'viewMode'
  | 'setViewMode'
  | 'showAll'
  | 'setShowAll'
  | 'bulkSelectionActive'
  | 'bulkSelectedIds'
  | 'setBulkSelectionActive'
  | 'toggleBulkSelectedId'
  | 'setBulkSelectedIds'
  | 'clearBulkSelection'
  | 'rightPanelOpen'
  | 'setRightPanelOpen'
  | 'mobileDrawerOpen'
  | 'setMobileDrawerOpen'
  | 'mobilePanelView'
  | 'setMobilePanelView'
>

/** Library-control and panel defaults owned by this slice. */
const LIBRARY_CONTROL_DEFAULTS = {
  searchQuery: '',
  typeFilter: 'all',
  semanticSearchEnabled: false,
  sortBy: 'updated',
  sortDir: 'desc',
  tagQuery: '',
  hasDescriptionOnly: false,
  viewMode: 'grid',
  showAll: false,
  bulkSelectionActive: false,
  bulkSelectedIds: new Set<string>(),
  rightPanelOpen: true,
} as const satisfies Pick<
  StudioState,
  | 'searchQuery'
  | 'typeFilter'
  | 'semanticSearchEnabled'
  | 'sortBy'
  | 'sortDir'
  | 'tagQuery'
  | 'hasDescriptionOnly'
  | 'viewMode'
  | 'showAll'
  | 'bulkSelectionActive'
  | 'bulkSelectedIds'
  | 'rightPanelOpen'
>

/** Builds the navigation, controls, and panel slice of the studio store. */
export const createUiSlice: StudioSlice<UiSlice> = (set) => ({
  ...LIBRARY_CONTROL_DEFAULTS,

  setView: (v) => set({ currentView: v }),

  commandOpen: false,
  setCommandOpen: (o) => set({ commandOpen: o }),
  shortcutsOpen: false,
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),

  selectedEntityId: null,
  editingEntityId: null,

  setSearchQuery: (q) => set({ searchQuery: q }),
  setTypeFilter: (t) => set({ typeFilter: t }),
  setSemanticSearchEnabled: (enabled) => set({ semanticSearchEnabled: enabled }),
  setSortBy: (s) => set({ sortBy: s }),
  setSortDir: (d) => set({ sortDir: d }),
  setTagQuery: (q) => set({ tagQuery: q }),
  setHasDescriptionOnly: (v) => set({ hasDescriptionOnly: v }),
  setViewMode: (m) => set({ viewMode: m }),
  setShowAll: (v) => set({ showAll: v }),

  // Bulk selection (#1342). Selection-mode transitions clear the selected set
  // so leaving the mode can never leave stale ids behind; the ids themselves
  // are replaced (never mutated) so subscribers re-render.
  setBulkSelectionActive: (active) =>
    set({ bulkSelectionActive: active, bulkSelectedIds: new Set<string>() }),
  toggleBulkSelectedId: (id) =>
    set((state) => {
      const next = new Set(state.bulkSelectedIds)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { bulkSelectedIds: next }
    }),
  setBulkSelectedIds: (ids) => set({ bulkSelectedIds: new Set(ids) }),
  clearBulkSelection: () => set({ bulkSelectedIds: new Set<string>() }),

  setRightPanelOpen: (o) => set({ rightPanelOpen: o }),

  mobileDrawerOpen: false,
  setMobileDrawerOpen: (o) => set({ mobileDrawerOpen: o }),
  mobilePanelView: 'nav',
  setMobilePanelView: (v: 'nav' | 'search') => set({ mobilePanelView: v }),
})

/** Union of the entity type filter and the `all` sentinel. */
export type TypeFilter = AnyEntityType | 'all'

/** Re-exported so callers can type a view id without importing the store. */
export type { ViewId }
