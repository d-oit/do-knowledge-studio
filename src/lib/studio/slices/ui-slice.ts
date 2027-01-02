/**
 * Navigation, library controls, and panel visibility (Plan 157 Phase 3).
 *
 * None of this is undoable — history covers the corpus, not the chrome. Some
 * of it IS persisted: `currentView`, `typeFilter`, `sortBy`, `sortDir`,
 * `tagQuery`, `hasDescriptionOnly`, `viewMode`, `showAll`, and
 * `rightPanelOpen` are in PERSISTED_KEYS, so a reload restores the user's
 * filters, layout, and panel state. What `partializePersistedState` drops is
 * the genuinely ephemeral set (searchQuery, selection, bulk undo, mobile
 * drawer), so typing a query never serializes the corpus.
 */
import type { ViewId, AnyEntityType } from '../types'
import { reconcileForActiveType } from '../entity-filter-pipeline'
import { sanitizePropertyPredicates } from '../property-predicates'
import type { ClaimOpenOutcome, StudioState } from '../store-types'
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
  | 'propertyPredicates'
  | 'setPropertyPredicates'
  | 'addPropertyPredicate'
  | 'removePropertyPredicate'
  | 'clearPropertyPredicates'
  | 'droppedPropertyPredicateFields'
  | 'viewMode'
  | 'setViewMode'
  | 'showAll'
  | 'setShowAll'
  | 'bulkSelectionActive'
  | 'bulkSelectedIds'
  | 'bulkUndoAvailable'
  | 'setBulkSelectionActive'
  | 'toggleBulkSelectedId'
  | 'setBulkSelectedIds'
  | 'clearBulkSelection'
  | 'rightPanelOpen'
  | 'setRightPanelOpen'
  | 'activeAiSessionId'
  | 'setActiveAiSessionId'
  | 'mobileDrawerOpen'
  | 'setMobileDrawerOpen'
  | 'mobilePanelView'
  | 'setMobilePanelView'
  | 'libraryClaimsMode'
  | 'claimsListQuery'
  | 'claimsListStatus'
  | 'claimsListEntityId'
  | 'claimsListScrollTop'
  | 'pendingClaimTarget'
  | 'openClaimsList'
  | 'exitClaimsList'
  | 'returnToClaimsList'
  | 'openClaimInEditor'
  | 'setClaimsListQuery'
  | 'setClaimsListStatus'
  | 'setClaimsListEntityId'
  | 'setClaimsListScrollTop'
  | 'clearPendingClaimTarget'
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
  bulkUndoAvailable: false,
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
  | 'bulkUndoAvailable'
  | 'rightPanelOpen'
>

/** Builds the navigation, controls, and panel slice of the studio store. */
export const createUiSlice: StudioSlice<UiSlice> = (set, get) => ({
  ...LIBRARY_CONTROL_DEFAULTS,

  // Structured property filters (Plan 299) start empty for every corpus; the
  // removal notice is ephemeral chrome and never persisted.
  propertyPredicates: [],
  droppedPropertyPredicateFields: [],

  // Claims-list session (#1343). Every `openClaimsList` call seeds a fresh
  // session from its target; returning from the editor reuses the stored
  // filters and scroll, which is what makes Back restore the list position.
  libraryClaimsMode: false,
  claimsListQuery: '',
  claimsListStatus: 'all',
  claimsListEntityId: null,
  claimsListScrollTop: 0,
  pendingClaimTarget: null,

  // Generic library entry (sidebar, Home "View all") is entity browsing, so
  // it ends any active claims-list session; only openClaimsList/return start one.
  setView: (v) =>
    set((state) =>
      v === 'library' && state.libraryClaimsMode
        ? { currentView: v, libraryClaimsMode: false }
        : { currentView: v },
    ),

  openClaimsList: (target) => {
    const claimId = target?.claimId ?? null
    // A claim handoff scopes the list to its owner note so the context the
    // user came from (related claims on the same note) is what Back restores.
    const ownerFromClaim = claimId
      ? get().claims.find((claim) => claim.id === claimId)?.entityId ?? null
      : null
    set({
      libraryClaimsMode: true,
      claimsListQuery: '',
      claimsListStatus: target?.status ?? 'all',
      claimsListEntityId: target?.entityId ?? ownerFromClaim,
      claimsListScrollTop: 0,
      pendingClaimTarget: claimId,
      currentView: 'library',
    })
  },

  exitClaimsList: () => set({ libraryClaimsMode: false }),

  returnToClaimsList: () => set({ libraryClaimsMode: true, currentView: 'library' }),

  // One-shot claim focus handoff, mirroring `startResumeDraft` (#1340): the
  // field is written here and consumed once by the editor's claims panel.
  openClaimInEditor: (claimId): ClaimOpenOutcome => {
    const claim = get().claims.find((c) => c.id === claimId)
    if (!claim) return 'missing'
    if (!get().entities.some((entity) => entity.id === claim.entityId)) return 'orphan'
    set({ pendingClaimTarget: claimId })
    get().startEdit(claim.entityId)
    return 'opened'
  },

  setClaimsListQuery: (q) => set({ claimsListQuery: q }),
  setClaimsListStatus: (s) => set({ claimsListStatus: s }),
  setClaimsListEntityId: (id) => set({ claimsListEntityId: id }),
  setClaimsListScrollTop: (top) => set({ claimsListScrollTop: top }),
  clearPendingClaimTarget: () => set({ pendingClaimTarget: null }),

  commandOpen: false,
  setCommandOpen: (o) => set({ commandOpen: o }),
  shortcutsOpen: false,
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),

  selectedEntityId: null,
  editingEntityId: null,

  setSearchQuery: (q) => set({ searchQuery: q }),
  // Switching type re-scopes structured property predicates (Plan 299): a
  // predicate on a field the new type does not declare is removed here rather
  // than left in place to hide every record. The removed field ids are
  // recorded so the advanced-filters panel can say what happened, and the list
  // is rewritten on every switch so a change that drops nothing also clears the
  // previous notice instead of leaving it stale on screen.
  setTypeFilter: (t) => {
    const reconciled = reconcileForActiveType(get().propertyPredicates, t, get().customEntityTypes)
    set({
      typeFilter: t,
      propertyPredicates: reconciled.propertyPredicates,
      droppedPropertyPredicateFields: reconciled.droppedFields,
    })
  },
  setSemanticSearchEnabled: (enabled) => set({ semanticSearchEnabled: enabled }),
  setSortBy: (s) => set({ sortBy: s }),
  setSortDir: (d) => set({ sortDir: d }),
  setTagQuery: (q) => set({ tagQuery: q }),
  setHasDescriptionOnly: (v) => set({ hasDescriptionOnly: v }),
  setPropertyPredicates: (predicates) =>
    set({
      propertyPredicates: sanitizePropertyPredicates(predicates),
      droppedPropertyPredicateFields: [],
    }),
  // One predicate per field: re-adding the same field edits it in place, so a
  // field can never be compared twice and results stay explainable.
  addPropertyPredicate: (predicate) =>
    set((state) => {
      const [parsed] = sanitizePropertyPredicates([predicate])
      if (parsed === undefined) return { droppedPropertyPredicateFields: [] }
      const next = state.propertyPredicates.filter((entry) => entry.field !== parsed.field)
      next.push(parsed)
      return { propertyPredicates: next, droppedPropertyPredicateFields: [] }
    }),
  removePropertyPredicate: (field) => {
    const current = get().propertyPredicates
    if (!current.some((entry) => entry.field === field)) return false
    set({
      propertyPredicates: current.filter((entry) => entry.field !== field),
      droppedPropertyPredicateFields: [],
    })
    return true
  },
  clearPropertyPredicates: () =>
    set({ propertyPredicates: [], droppedPropertyPredicateFields: [] }),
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

  // AI Harness session (#1446). Persisted so a reload restores the active
  // session. Null means ephemeral (unsaved) chat.
  activeAiSessionId: null,
  setActiveAiSessionId: (id) => set({ activeAiSessionId: id }),

  mobileDrawerOpen: false,
  setMobileDrawerOpen: (o) => set({ mobileDrawerOpen: o }),
  mobilePanelView: 'nav',
  setMobilePanelView: (v: 'nav' | 'search') => set({ mobilePanelView: v }),
})

/** Union of the entity type filter and the `all` sentinel. */
export type TypeFilter = AnyEntityType | 'all'

/** Re-exported so callers can type a view id without importing the store. */
export type { ViewId }
