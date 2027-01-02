/**
 * Full shape of the studio store state and actions (Plan 157 Phase 3).
 *
 * Extracted from `store.ts` so the slice creators in `./slices/` can type
 * against the composed store without importing the store itself — a static
 * cycle back into `store.ts` would leave the slice module's bindings in the
 * temporal dead zone whenever the slice is the entry module.
 */
import type {
  AnyEntityType,
  ChatMessage,
  Claim,
  Entity,
  VerificationStatus,
  ViewId,
} from './types'
import type { ClaimReviewOutcome } from './claim-review'
import type { CustomFieldKind, CustomTypeDef, CustomTypeTone } from './custom-types'
import type { SynthesisProposal } from '@/lib/synthesis/types'
import type { SavedGraphView } from './graph-views'
import type { SavedSearch, SavedSearchInput, SavedSearchMutation } from './saved-searches'
import type { PropertyPredicate } from './property-predicates'
import type { ValidatedGraph, ValidatedMindMap, ValidatedLink, ValidatedTag } from './schema'
import type { HistorySnapshot } from './history-snapshot'
import type { RecoveryPersistFailure } from './recovery-helpers'
import type { BulkTagChangeInput, BulkTagCommitOutcome } from './bulk-tagging'
import type { EditorDraft } from '@/lib/editor'
import type { SyncScope } from 'dks-core'

/** Optional graph/mindmap metadata attached to an import operation. */
export interface ImportOptions {
  graph?: ValidatedGraph
  mindMap?: ValidatedMindMap
  links?: ValidatedLink[]
  tags?: ValidatedTag[]
  /** Saved graph views restored from a backup; omitted imports keep the current list. */
  graphViews?: SavedGraphView[]
  /** Custom entity types restored from a backup; omitted imports keep the current list. */
  customEntityTypes?: CustomTypeDef[]
  /** Saved collections restored from a backup; omitted imports keep the current list. */
  savedSearches?: SavedSearch[]
}

/** Verification-state filter of the library claims list (#1343). */
export type ClaimStatusFilter = VerificationStatus | 'all'

/** Handoff that seeds the claims list when it opens (#1343). */
export interface ClaimsListTarget {
  /** Verification state the list starts filtered to. */
  status?: ClaimStatusFilter
  /** Owner note the list starts scoped to. */
  entityId?: string
  /** Claim to land on: scopes the list to its owner and focus-hands it off. */
  claimId?: string
}

/** Outcome of {@link StudioState.openClaimInEditor}. */
export type ClaimOpenOutcome = 'opened' | 'missing' | 'orphan'

/** Full shape of the Zustand store state and actions. */
export interface StudioState {
  // Navigation
  currentView: ViewId
  setView: (v: ViewId) => void
  /** Opens (creating on first use) the note for the given calendar day. */
  openDailyNote: (now?: Date) => void
  /** User-defined entity types, persisted with the corpus. */
  customEntityTypes: CustomTypeDef[]
  /** Adds a type and returns its id, or null when the list is full or invalid. */
  addCustomEntityType: (label: string, tone?: CustomTypeTone) => string | null
  /** Removes an unused type; false when it does not exist or is still in use. */
  removeCustomEntityType: (id: string) => boolean
  /** Adds a field to a custom type; null when unknown, full, or invalid. */
  addCustomTypeField: (typeId: string, label: string, kind?: CustomFieldKind) => string | null
  /** Removes a field from a custom type; false when unknown. */
  removeCustomTypeField: (typeId: string, fieldId: string) => boolean
  commandOpen: boolean
  setCommandOpen: (open: boolean) => void
  shortcutsOpen: boolean
  setShortcutsOpen: (open: boolean) => void

  // Entities
  entities: Entity[]
  selectedEntityId: string | null
  editingEntityId: string | null
  /** Title draft handed to the editor by a create command, consumed on read.
   * The command palette's typed query lands here so "create new entity" does
   * not throw away what the user already typed (ADR 017 follow-up). */
  pendingEntityName: string | null
  selectEntity: (id: string | null) => void
  startEdit: (id: string) => void
  /** Opens a blank draft. `name`, when given and non-blank, pre-fills the
   * editor's title field via {@link StudioState.pendingEntityName}. */
  startNew: (name?: string) => void
  clearPendingEntityName: () => void
  /** One-shot draft selection handed to the editor by a Resume action
   * (#1340). The editor adopts the record — including its original storage
   * id — once on read; see {@link StudioState.startResumeDraft}. */
  pendingResumeDraft: EditorDraft | null
  /** Opens the editor on an unfinished new-note draft, keeping the draft's
   * original id so autosave and the commit flow keep addressing the same
   * record. Consumed once by the editor's draft hook. */
  startResumeDraft: (draft: EditorDraft) => void
  clearPendingResumeDraft: () => void
  saveEntity: (e: Entity) => void
  commitEntity: (e: Entity) => void
  /** Writes a stored revision back as the current entity (undoable, #1060). */
  restoreEntityRevision: (snapshot: Entity) => void
  /** Atomically commit several entities under a single history snapshot.
   * Use for reciprocal writes (a save plus its backlinks) so one Undo
   * restores the whole operation, not just the last write. */
  commitEntities: (entities: Entity[]) => void
  /** Re-plans one tag change against the CURRENT corpus and commits it as a
   * single batch (#1342). A no-op plan writes nothing and creates no history
   * entry; the outcome carries the counts the UI announces. */
  applyBulkTagChange: (input: BulkTagChangeInput) => BulkTagCommitOutcome
  finishEditing: () => void
  navigateToView: (v: ViewId) => void
  deleteEntity: (id: string) => void
  /** Merges loser into survivor: moves claims/links/refs, keeps loser name as alias (undoable, #1134). */
  mergeEntities: (survivorId: string, loserId: string) => boolean

  // History (undo/redo). Each entry carries the entity AND claim corpus so a
  // single step restores a complete, consistent state (Plan 157, D1.6).
  entityHistory: HistorySnapshot[]
  historyIndex: number
  pushHistory: () => void
  undo: () => void
  redo: () => void

  // Claims
  claims: Claim[]
  addClaim: (claim: Omit<Claim, 'id'>) => void
  /** Atomically add several claims under a single history snapshot. */
  addClaims: (claims: Omit<Claim, 'id'>[]) => void
  updateClaim: (id: string, updates: Partial<Omit<Claim, 'id' | 'entityId'>>) => void
  /** Records a review decision and reschedules the claim's next review. */
  recordClaimReview: (id: string, outcome: ClaimReviewOutcome) => void
  deleteClaim: (id: string) => void

  // Synthesis inbox (#1057). Proposals are reviewed records, never corpus
  // entries: accepting is what creates the entity or claim, through the
  // actions above, so one Undo reverses it.
  proposals: SynthesisProposal[]
  addProposals: (proposals: SynthesisProposal[]) => void
  acceptProposal: (id: string) => void
  rejectProposal: (id: string) => void
  setProposalStatus: (id: string, status: SynthesisProposal['status']) => void

  // Library controls
  searchQuery: string
  setSearchQuery: (q: string) => void
  typeFilter: AnyEntityType | 'all'
  setTypeFilter: (t: AnyEntityType | 'all') => void
  semanticSearchEnabled: boolean
  setSemanticSearchEnabled: (enabled: boolean) => void
  sortBy: 'name' | 'created' | 'updated'
  setSortBy: (s: 'name' | 'created' | 'updated') => void
  sortDir: 'asc' | 'desc'
  setSortDir: (d: 'asc' | 'desc') => void
  /** Advanced-filter substring matched against entity tags (persisted). */
  tagQuery: string
  setTagQuery: (q: string) => void
  /** Advanced filter: hide entities whose description is blank (persisted). */
  hasDescriptionOnly: boolean
  setHasDescriptionOnly: (v: boolean) => void
  /**
   * Structured property predicates for the active custom type (Plan 299,
   * persisted). One predicate per field; a predicate the active type cannot
   * answer is removed by the type change itself, not left to hide records.
   */
  propertyPredicates: PropertyPredicate[]
  /** Sets the whole list, e.g. when a saved collection is applied. */
  setPropertyPredicates: (predicates: readonly PropertyPredicate[]) => void
  /** Adds or replaces the predicate for the same field. */
  addPropertyPredicate: (predicate: PropertyPredicate) => void
  /** Removes the predicate for one field; false when none was stored. */
  removePropertyPredicate: (field: string) => boolean
  clearPropertyPredicates: () => void
  /**
   * Field ids the last type change (or field deletion) stripped from
   * {@link StudioState.propertyPredicates}, so the UI can explain the removal
   * instead of showing fewer results for no visible reason. Ephemeral.
   */
  droppedPropertyPredicateFields: string[]
  /** Library layout: card grid or the entity table (persisted). */
  viewMode: 'grid' | 'list'
  setViewMode: (m: 'grid' | 'list') => void
  /** Whether the large-list cap is lifted (persisted, so it survives a reload). */
  showAll: boolean
  setShowAll: (v: boolean) => void
  /** Library selection mode (#1342): rows show checkboxes instead of opening.
   * Ephemeral chrome — never persisted. */
  bulkSelectionActive: boolean
  /** Selected entity ids, tracked independently of mounted rows so a
   * virtualized scroll, layout switch, or re-sort never loses them (#1342). */
  bulkSelectedIds: ReadonlySet<string>
  /** True only while the latest history step is the bulk tag change the
   * Library bar just committed. Every other history write or inbound sync
   * clears it, so the bar's Undo can never revert a later edit (#1342
   * follow-up). Ephemeral. */
  bulkUndoAvailable: boolean
  /** Enters or exits selection mode; either transition clears the selection. */
  setBulkSelectionActive: (active: boolean) => void
  toggleBulkSelectedId: (id: string) => void
  setBulkSelectedIds: (ids: Iterable<string>) => void
  clearBulkSelection: () => void

  // Claims-list navigation (#1343). Session state: none of it is persisted,
  // so a reload always starts on entity browsing.
  /** Whether the library renders the filterable claims list instead of entities. */
  libraryClaimsMode: boolean
  /** Statement-text filter of the claims list. */
  claimsListQuery: string
  /** Verification-state filter of the claims list. */
  claimsListStatus: ClaimStatusFilter
  /** Owner note the claims list is scoped to, or null for every claim. */
  claimsListEntityId: string | null
  /** Saved list scroll position, restored when the list remounts (Back). */
  claimsListScrollTop: number
  /** One-shot claim focus handoff consumed by the editor's claims panel. */
  pendingClaimTarget: string | null
  /** Opens the library on the claims list, seeded by the optional target. */
  openClaimsList: (target?: ClaimsListTarget) => void
  /** Leaves the claims list back to entity browsing. */
  exitClaimsList: () => void
  /** Returns to the claims list with its filters and scroll intact (Back). */
  returnToClaimsList: () => void
  /**
   * Opens a claim's owning note in the editor and focus-hands the claim off
   * via {@link StudioState.pendingClaimTarget}. Never mutates state when the
   * claim or its owner no longer exists.
   */
  openClaimInEditor: (claimId: string) => ClaimOpenOutcome
  setClaimsListQuery: (q: string) => void
  setClaimsListStatus: (s: ClaimStatusFilter) => void
  setClaimsListEntityId: (id: string | null) => void
  setClaimsListScrollTop: (top: number) => void
  clearPendingClaimTarget: () => void

  // Chat
  chat: ChatMessage[]
  chatLoading: boolean
  sendMessage: (content: string) => Promise<void>
  clearChat: () => void

  // Right panel
  rightPanelOpen: boolean
  setRightPanelOpen: (o: boolean) => void

  // AI Harness session (#1446)
  /** Active AI session ID. Null means no session is selected (ephemeral chat). */
  activeAiSessionId: string | null
  setActiveAiSessionId: (id: string | null) => void

  // Sync scope (#1448, Plan 290)
  /** Active sync scope. Defaults to `all` (legacy mode) for backward compatibility. */
  syncScope: SyncScope
  setSyncScope: (scope: SyncScope) => void

  // Mobile drawer (visible below lg)
  mobileDrawerOpen: boolean
  setMobileDrawerOpen: (o: boolean) => void
  mobilePanelView: 'nav' | 'search'
  setMobilePanelView: (v: 'nav' | 'search') => void

  // Import / reset
  importData: (entities: Entity[], claims: Claim[], options?: ImportOptions) => void
  importWithRollback: (entities: Entity[], claims: Claim[], options?: ImportOptions) => ImportOutcome
  resetStore: () => void

  // Graph, mind map, links, and tags
  graph: ValidatedGraph | undefined
  mindMap: ValidatedMindMap | undefined
  links: ValidatedLink[] | undefined
  tags: ValidatedTag[] | undefined

  // Saved graph views (#1058)
  graphViews: SavedGraphView[]
  saveGraphView: (view: SavedGraphView) => void
  deleteGraphView: (id: string) => void

  // Saved collections (ADR 060, #1137). Durable user data next to the saved
  // graph views: they ride the envelope and backups, and mutating one never
  // touches the notes it matched.
  savedSearches: SavedSearch[]
  /** Saves a collection; the refusal reason names why nothing was stored. */
  addSavedSearch: (input: SavedSearchInput) => SavedSearchMutation
  /** Renames a collection in place; the refusal reason names why nothing changed. */
  renameSavedSearch: (id: string, name: string) => SavedSearchMutation
  /** Removes a collection; false when the id is unknown. */
  removeSavedSearch: (id: string) => boolean

  // Theme handled by next-themes — store tracks UI side effects only
}

/**
 * Outcome of an import-with-rollback.
 *
 * `backupPersisted` is separate from `success` on purpose: the import can
 * succeed while leaving the user with no way back to the corpus it replaced.
 * Callers must not report a clean import when it is `false`.
 */
export type ImportOutcome =
  | { success: true; backupPersisted: boolean; backupFailure?: RecoveryPersistFailure }
  | { success: false; error: string }
