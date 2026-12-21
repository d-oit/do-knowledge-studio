/**
 * Cross-tab propagation of the shared list slices (saved searches, graph views,
 * custom entity types).
 *
 * These lists are shared state, not per-tab view state, so they are broadcast
 * when they change and applied when a peer sends them. `chat` and `proposals`
 * are deliberately absent: chat is this tab's conversation, and the review
 * inbox holds tab-local pending decisions that a peer's empty list must not
 * wipe.
 *
 * Applying is a union merge, not a replacement (plan 264 review): two tabs
 * editing different items at once must both survive. Deletions travel as id
 * lists and are arbitrated through the session tombstone registry, the same
 * way the corpus handles them.
 */
import type { StoreSnapshot } from './cross-tab'
import { jsonChanged, mergeSharedList, removedIds } from './cross-tab-merge'
import { getListDeletions, recordListDeletions, type SharedListKind } from './cross-tab-tombstones'
import { syncCustomEntityTypes } from './entity-types'
import { toEntityTypeDef } from './custom-types'
import { MAX_SAVED_GRAPH_VIEWS, type SavedGraphView } from './graph-views'
import { MAX_SAVED_SEARCHES, type SavedSearch } from './saved-searches'
import { MAX_CUSTOM_TYPES, type CustomTypeDef } from './custom-types'



/** The shared list slices, in a fixed order for iteration. */
export const SHARED_LIST_KEYS = ['savedSearches', 'graphViews', 'customEntityTypes'] as const

/** Remote shared list fields carried by an envelope (each optional). */
export interface RemoteSharedLists {
  savedSearches?: SavedSearch[]
  graphViews?: SavedGraphView[]
  customEntityTypes?: CustomTypeDef[]
}

/** Per-list deletion ids carried by one message (absent list = no deletion news). */
export type SharedListDeletions = Partial<Record<SharedListKind, readonly string[]>>

/**
 * Copies each shared list that differs from the local union into the patch.
 * Assignments are per key so each list keeps its own element type; the remote
 * slice is untrusted, but callers only reach here after `sanitizeHydration`
 * validated it against the persisted schema.
 */
export const setSharedListsIfChanged = (
  patch: Partial<StoreSnapshot>,
  current: StoreSnapshot,
  remote: RemoteSharedLists,
): void => {
  const savedSearches = remote.savedSearches
  if (savedSearches !== undefined) {
    const merged = mergeSharedList(
      current.savedSearches,
      savedSearches,
      getListDeletions('savedSearches'),
      MAX_SAVED_SEARCHES,
    )
    if (jsonChanged(current.savedSearches, merged)) patch.savedSearches = merged
  }
  const graphViews = remote.graphViews
  if (graphViews !== undefined) {
    const merged = mergeSharedList(
      current.graphViews,
      graphViews,
      getListDeletions('graphViews'),
      MAX_SAVED_GRAPH_VIEWS,
    )
    if (jsonChanged(current.graphViews, merged)) patch.graphViews = merged
  }
  const customEntityTypes = remote.customEntityTypes
  if (customEntityTypes !== undefined) {
    const merged = mergeSharedList(
      current.customEntityTypes,
      customEntityTypes,
      getListDeletions('customEntityTypes'),
      MAX_CUSTOM_TYPES,
    )
    if (jsonChanged(current.customEntityTypes, merged)) patch.customEntityTypes = merged
  }
}

/** Whether any shared list differs from the remote envelope. */
export const sharedListsChanged = (current: StoreSnapshot, remote: RemoteSharedLists): boolean =>
  SHARED_LIST_KEYS.some((key) => jsonChanged(current[key], remote[key]))

/**
 * Whether a tombstone alone can still change the outcome. A stale snapshot
 * re-sending a deleted id leaves the payload equal to local state, so without
 * this the deletion news would be silently dropped.
 */
export const hasListTombstones = (): boolean => SHARED_LIST_KEYS.some((key) => getListDeletions(key).size > 0)

/** The registry that the runtime entity-type lookup reads must match the store. */
export const syncTypeRegistry = (types: readonly CustomTypeDef[]): void => {
  syncCustomEntityTypes(types.map(toEntityTypeDef))
}

/** Reads one message's per-list deletion ids. */
export const sharedListDeletionsOf = (message: {
  deletedSavedSearches?: readonly string[]
  deletedGraphViews?: readonly string[]
  deletedCustomEntityTypes?: readonly string[]
}): SharedListDeletions => ({
  savedSearches: message.deletedSavedSearches,
  graphViews: message.deletedGraphViews,
  customEntityTypes: message.deletedCustomEntityTypes,
})

/** Records inbound list deletions into the session tombstone registry. */
export const recordSharedListDeletions = (deletions: SharedListDeletions, timestamp: number): void => {
  for (const kind of SHARED_LIST_KEYS) {
    const ids = deletions[kind]
    if (ids?.length) recordListDeletions(kind, ids, timestamp)
  }
}

/** Diffs two local snapshots and records/broadcasts the per-list removals. */
export const collectSharedListDeletions = (
  previous: StoreSnapshot,
  next: StoreSnapshot,
  timestamp: number,
): SharedListDeletions => {
  const deletions: SharedListDeletions = {
    savedSearches: removedIds(previous.savedSearches, next.savedSearches),
    graphViews: removedIds(previous.graphViews, next.graphViews),
    customEntityTypes: removedIds(previous.customEntityTypes, next.customEntityTypes),
  }
  for (const kind of SHARED_LIST_KEYS) recordListDeletions(kind, deletions[kind] ?? [], timestamp)
  return deletions
}
