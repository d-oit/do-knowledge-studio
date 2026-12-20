/**
 * Shared list slices for cross-tab synchronization.
 *
 * These are persisted library state that every tab must agree on, unlike the
 * per-tab view state (`chat`, `proposals`, editor drafts) that never crosses a
 * tab boundary. Both directions of the sync live here: deciding whether a
 * shared list changed (for broadcasting and for accepting an envelope) and
 * copying the changed ones into the store patch.
 */
import { jsonChanged } from './cross-tab-merge'
import { syncCustomEntityTypes } from './entity-types'
import { toEntityTypeDef } from './custom-types'
import type { CustomTypeDef } from './custom-types'
import type { SavedGraphView } from './graph-views'
import type { SavedSearch } from './saved-searches'

/**
 * Persisted list slices that are shared state, not per-tab view state:
 * propagated when they change, applied when a peer sends them.
 * `chat` and `proposals` are deliberately absent: chat is this tab's
 * conversation, and the review inbox holds tab-local pending decisions that a
 * peer's empty list must not wipe.
 */
export const SHARED_LIST_KEYS = ['savedSearches', 'graphViews', 'customEntityTypes'] as const

/** The shared list fields a remote envelope may carry. */
export interface SharedListFields {
  savedSearches?: SavedSearch[]
  graphViews?: SavedGraphView[]
  customEntityTypes?: CustomTypeDef[]
}

/** True when any shared list in `remote` differs from `current`. */
export const sharedListsChanged = (
  current: SharedListFields,
  remote: SharedListFields,
): boolean => SHARED_LIST_KEYS.some((key) => jsonChanged(current[key], remote[key]))

/**
 * Copies each shared list that differs from local into the patch.
 * Assignments are per key so each list keeps its own element type; the
 * remote slice is untrusted, but the caller only reaches here after
 * `sanitizeHydration` validated it against the persisted schema.
 */
export const setSharedListsIfChanged = (
  patch: SharedListFields,
  current: SharedListFields,
  remote: SharedListFields,
): void => {
  const savedSearches = remote.savedSearches
  if (savedSearches !== undefined && jsonChanged(current.savedSearches, savedSearches)) {
    patch.savedSearches = savedSearches
  }
  const graphViews = remote.graphViews
  if (graphViews !== undefined && jsonChanged(current.graphViews, graphViews)) {
    patch.graphViews = graphViews
  }
  const customEntityTypes = remote.customEntityTypes
  if (customEntityTypes !== undefined && jsonChanged(current.customEntityTypes, customEntityTypes)) {
    patch.customEntityTypes = customEntityTypes
  }
}

/**
 * Reconciles the runtime type registry after a remote update. The store is
 * not the only consumer of custom types: badges, the picker and filter
 * options read the registry, which local actions and hydration already
 * resync. Without this, a tab keeps offering a type a peer deleted until it
 * reloads (plan 264 review).
 */
export const syncRemoteCustomEntityTypes = (remote: SharedListFields): void => {
  if (remote.customEntityTypes === undefined) return
  syncCustomEntityTypes(remote.customEntityTypes.map(toEntityTypeDef))
}
