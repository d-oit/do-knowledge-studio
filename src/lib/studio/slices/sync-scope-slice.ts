/**
 * Sync scope slice (#1448, Plan 290 PR 1).
 *
 * Holds the active sync scope — what subset of the canonical library enters
 * a sync room. Defaults to `all` (legacy whole-corpus mode) for backward
 * compatibility. Users opt into `local-only` or `selected` for stricter
 * isolation via the UI (PR 3).
 *
 * The scope is enforced at the Y.Doc write boundary (src/lib/sync/scope.ts),
 * not just in the UI. This slice only holds the user's choice.
 */
import { DEFAULT_SYNC_SCOPE, type SyncScope } from 'dks-core'
import type { StudioState } from '../store-types'
import type { StudioSlice } from './slice-types'

/** Keys owned by the sync-scope slice. */
export type SyncScopeSlice = Pick<StudioState, 'syncScope' | 'setSyncScope'>

/** Builds the sync-scope slice of the studio store. */
export const createSyncScopeSlice: StudioSlice<SyncScopeSlice> = (set) => ({
  syncScope: DEFAULT_SYNC_SCOPE,

  setSyncScope: (scope: SyncScope) => {
    set({ syncScope: scope })
  },
})
