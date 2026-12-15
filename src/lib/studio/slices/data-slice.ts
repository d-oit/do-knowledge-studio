/**
 * Import, rollback, and reset slice (Plan 157 Phase 3).
 *
 * Import replaces the whole corpus, so it rebases the undo baseline onto the
 * newly imported data rather than leaving the pre-import corpus as the next
 * undo target. The rollback path snapshots the pre-import state (including
 * claims and the canvas fields) so a failed swap is fully reversible.
 */
import { pruneDanglingCanvasRefs } from '../canvas-refs'
import { syncCustomEntityTypes } from '../entity-types'
import { toEntityTypeDef } from '../custom-types'
import { snapshotCorpus } from '../history-snapshot'
import { buildRecoverySnapshot, persistRecoverySnapshot } from '../recovery-helpers'
import { buildSeedState } from '../seed-state'
import type { Entity, Claim } from '../types'
import type { ImportOptions, StudioState } from '../store-types'
import { abortChatSend, resetSearchCache } from './chat-slice'
import type { StudioSlice } from './slice-types'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for import/rollback/reset slice logs. */
const log = logger.child({ area: 'store' })

/** Keys owned by the import/reset slice. */
export type DataSlice = Pick<StudioState, 'importData' | 'importWithRollback' | 'resetStore'>

/** Shared tail of every corpus replacement: new baseline, no selection. */
const corpusPatch = (entities: Entity[], claims: Claim[], options?: ImportOptions) => {
  const canvas = pruneDanglingCanvasRefs(
    { graph: options?.graph, mindMap: options?.mindMap, links: options?.links },
    new Set(entities.map((entity) => entity.id)),
  )
  return {
    entities,
    claims,
    selectedEntityId: null,
    editingEntityId: null,
    bulkSelectionActive: false,
    bulkSelectedIds: new Set<string>(),
    // A corpus swap invalidates any Library bulk-undo shortcut.
    bulkUndoAvailable: false,
    currentView: 'library' as const,
    entityHistory: [snapshotCorpus(entities, claims, { graph: canvas.graph, mindMap: canvas.mindMap, links: canvas.links })],
    historyIndex: 0,
    graph: canvas.graph,
    mindMap: canvas.mindMap,
    links: canvas.links,
    tags: options?.tags,
    // A plain JSON import carries no views, so it must not discard the ones
    // already saved; only a backup restore replaces the list.
    ...(options?.graphViews ? { graphViews: options.graphViews } : {}),
    // Same rule for custom types: only a backup restore replaces the list.
    ...(options?.customEntityTypes ? { customEntityTypes: options.customEntityTypes } : {}),
    // Same rule for saved collections (ADR 060): only a backup restore
    // replaces the list; an empty array is a real replacement.
    ...(options?.savedSearches ? { savedSearches: options.savedSearches } : {}),
  }
}

/** Full state written by `resetStore` and by the last-ditch rollback fallback. */
const seedPatch = () => {
  const seed = buildSeedState()
  return {
    ...seed,
    selectedEntityId: null,
    editingEntityId: null,
    // Claims-list session chrome (#1343): a reset starts entity browsing,
    // never a leftover claims session or focus target.
    libraryClaimsMode: false,
    claimsListQuery: '',
    claimsListStatus: 'all' as const,
    claimsListEntityId: null,
    claimsListScrollTop: 0,
    pendingClaimTarget: null,
    bulkSelectionActive: false,
    bulkSelectedIds: new Set<string>(),
    bulkUndoAvailable: false,
    entityHistory: [
      snapshotCorpus(seed.entities, seed.claims, { graph: seed.graph, mindMap: seed.mindMap, links: seed.links }),
    ],
    historyIndex: 0,
  }
}

/** Builds the import/reset slice of the studio store. */
export const createDataSlice: StudioSlice<DataSlice> = (set, get) => ({
  importData: (entities, claims, options) => {
    // Cancel any pending chat retrieval so it can't answer from the
    // pre-import corpus, then drop the stale cached search index.
    abortChatSend(get, set)
    resetSearchCache()
    set(corpusPatch(entities, claims, options))
  },

  importWithRollback: (entities, claims, options) => {
    // Cancel any pending chat retrieval and drop the cached index before
    // swapping corpora; on rollback the restored snapshot references force
    // a clean rebuild on next search.
    abortChatSend(get, set)
    resetSearchCache()
    if (options?.customEntityTypes) {
      syncCustomEntityTypes(options.customEntityTypes.map(toEntityTypeDef))
    }
    const preImport = get()
    const snapshot = buildRecoverySnapshot(preImport)
    const backup = persistRecoverySnapshot(snapshot)
    try {
      set(corpusPatch(entities, claims, options))
      // The import replaced the corpus the snapshot protects. Reporting
      // `success` alone would tell the user they are safe when no backup of the
      // corpus they just left exists.
      return {
        success: true,
        backupPersisted: backup.persisted,
        ...(backup.persisted ? {} : { backupFailure: backup.reason }),
      }
    } catch (err) {
      try {
        set({
          entities: snapshot.entities,
          claims: snapshot.claims,
          entityHistory: snapshot.entityHistory,
          historyIndex: snapshot.historyIndex,
          graph: snapshot.graph,
          mindMap: snapshot.mindMap,
          links: snapshot.links,
          tags: snapshot.tags,
          savedSearches: preImport.savedSearches,
          // A failed import may have replaced the saved-view list before
          // failing: restore it along with the corpus, or the rolled-back
          // library keeps the incoming definitions (#1332).
          graphViews: preImport.graphViews,
          // The import above may have replaced the persisted type list (and
          // synced the registry to it) before failing: restore both, or the
          // runtime registry holds definitions the corpus no longer has.
          customEntityTypes: preImport.customEntityTypes,
          // A failed import cleared the view and both selections; restoring
          // only the corpus left the user staring at an empty Library with
          // nothing selected. Put them back where they were.
          currentView: preImport.currentView,
          selectedEntityId: preImport.selectedEntityId,
          editingEntityId: preImport.editingEntityId,
          bulkSelectionActive: preImport.bulkSelectionActive,
          bulkSelectedIds: preImport.bulkSelectedIds,
          // Do not restore the shortcut: a failed import is not proof that
          // the restored history still has the bulk step as its head.
          bulkUndoAvailable: false,
        })
        syncCustomEntityTypes(preImport.customEntityTypes.map(toEntityTypeDef))
      } catch {
        // The last-ditch reset can itself throw when the underlying storage is
        // still failing. Swallow it rather than let it escape `importWithRollback`,
        // which would reject instead of returning { success: false } — a caller
        // awaiting this gets a stuck promise and no error to show.
        try {
          set(seedPatch())
        } catch (seedError) {
          log.error('Studio could not reset after a failed import', { error: seedError })
        }
      }
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Import failed, state restored.',
      }
    }
  },

  resetStore: () => {
    // Returning to the seed workspace — release any large cached index and
    // drop any pending chat retrieval so it can't answer post-reset.
    abortChatSend(get, set)
    resetSearchCache()
    set(seedPatch())
  },
})
