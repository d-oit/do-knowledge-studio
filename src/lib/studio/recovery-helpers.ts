/**
 * Pre-import recovery restore (Issues #1327, #1332).
 *
 * The snapshot storage half (keys, guards, availability) lives in
 * `recovery-snapshot-store.ts` and is re-exported here so existing importers
 * keep one module. This file owns the restore itself: applying the snapshot to
 * the store, awaiting the persistence write that apply triggered, and verifying
 * the persisted record's CONTENT before the snapshot — the only pre-import
 * copy — is cleared.
 */
import type { z } from 'zod'
import type { Entity, Claim } from './types'
import type { ValidatedGraph, ValidatedMindMap, ValidatedLink, ValidatedTag } from './schema'
import { RecoverySnapshotSchema } from './schema'
import type { HistorySnapshot } from './history-snapshot'
import { reconcileSnapshot } from './history-snapshot'
import { pruneDanglingCanvasRefs } from './canvas-refs'
import { useStudioStore } from './store'
import { isSyncBlocked } from './hydration-guard'
import { sameJson } from './canonical-storage-at-rest'
import {
  readCanonicalPersistedEnvelope,
  whenCanonicalWriteSettles,
} from './canonical-storage'
import { syncCustomEntityTypes } from './entity-types'
import { toEntityTypeDef } from './custom-types'
import { readRecoverySnapshot } from './recovery-snapshot-store'
import { consumeRecoverySnapshot } from './recovery-snapshot-store'

/** Public snapshot-storage API moved to `recovery-snapshot-store.ts`. */
export {
  MAX_RECOVERY_SIZE_BYTES,
  RECOVERY_IMMEDIATE_KEY,
  RECOVERY_SNAPSHOT_KEY,
  RECOVERY_TTL_MS,
  buildRecoverySnapshot,
  consumeRecoverySnapshot,
  clearStoredRecoverySnapshot,
  describeRecoverySnapshot,
  estimateRecoverySnapshotExclusion,
  persistRecoverySnapshot,
  readRecoverySnapshot,
  subscribeToRecoveryAvailability,
} from './recovery-snapshot-store'
export type {
  RecoveryPersistFailure,
  RecoveryPersistResult,
  RecoverySnapshot,
  RecoverySnapshotSummary,
} from './recovery-snapshot-store'

/** Validated snapshot shape extracted from the Zod schema. */
type ValidatedRecoverySnapshot = Omit<
  z.infer<typeof RecoverySnapshotSchema>['snapshot'],
  'entityHistory'
> & { entityHistory: HistorySnapshot[] }

/** The corpus fields a restore writes, frozen so later edits cannot blur verification. */
interface RestoredCorpus {
  entities: unknown
  claims: unknown
  graph: unknown
  mindMap: unknown
  links: unknown
  tags: unknown
  graphViews: unknown
  customEntityTypes: unknown
}

/**
 * Applies a validated recovery snapshot to the Zustand store (#1332).
 *
 * Legacy snapshots (pre-#1332) have no `graphViews`/`customEntityTypes` keys:
 * those fields are omitted from the patch, so the store keeps its current
 * values. New snapshots carry both — including empty arrays — so a corpus that
 * had no views or custom types restores to exactly that, and the runtime
 * custom-type registry is re-synced to the restored definitions.
 */
const applyRecoverySnapshot = (snapshot: ValidatedRecoverySnapshot): void => {
  // Reconcile the current canvas as well as each undo step: older recovery
  // snapshots may contain edges or links whose entities were already removed.
  const canvas = pruneDanglingCanvasRefs(
    {
      graph: snapshot.graph as ValidatedGraph | undefined,
      mindMap: snapshot.mindMap as ValidatedMindMap | undefined,
      links: snapshot.links as ValidatedLink[] | undefined,
    },
    new Set((snapshot.entities as Entity[]).map((entity) => entity.id)),
  )
  const entityHistory = snapshot.entityHistory.map(reconcileSnapshot)
  useStudioStore.setState({
    entities: reconcileSnapshot({
      entities: snapshot.entities as Entity[],
      claims: snapshot.claims as Claim[],
    }).entities,
    claims: snapshot.claims as Claim[],
    entityHistory,
    historyIndex: Math.min(snapshot.historyIndex, entityHistory.length - 1),
    graph: canvas.graph,
    mindMap: canvas.mindMap,
    links: canvas.links,
    tags: snapshot.tags as ValidatedTag[] | undefined,
    ...(snapshot.graphViews !== undefined ? { graphViews: snapshot.graphViews } : {}),
    ...(snapshot.customEntityTypes !== undefined
      ? { customEntityTypes: snapshot.customEntityTypes }
      : {}),
    // Saved collections (ADR 060): legacy snapshots carry no field, so the
    // store keeps its current list; new snapshots always restore their own.
    ...(snapshot.savedSearches !== undefined ? { savedSearches: snapshot.savedSearches } : {}),
  })
  // The registry must match the restored definitions, or the type picker keeps
  // offering types the restored corpus no longer defines.
  if (snapshot.customEntityTypes !== undefined) {
    syncCustomEntityTypes(snapshot.customEntityTypes.map(toEntityTypeDef))
  }
}

/** Freezes the just-applied corpus so verification compares settled values. */
const freezeRestoredCorpus = (): RestoredCorpus => {
  const state = useStudioStore.getState()
  return structuredClone({
    entities: state.entities,
    claims: state.claims,
    graph: state.graph ?? null,
    mindMap: state.mindMap ?? null,
    links: state.links ?? null,
    tags: state.tags ?? null,
    graphViews: state.graphViews,
    customEntityTypes: state.customEntityTypes,
  })
}

/**
 * Whether the persisted record IS the corpus the restore applied.
 *
 * Count equality is not verification: two libraries with the same entity count
 * but different ids, changed text under identical ids, or different claims
 * must all fail here (issue #1327). Canvas fields go through the same
 * `?? null` normalization the persist partialize uses.
 */
const sameRestoredCorpus = (persisted: unknown, applied: RestoredCorpus): boolean => {
  if (typeof persisted !== 'object' || persisted === null) return false
  const state = persisted as Record<string, unknown>
  return (
    sameJson(state.entities, applied.entities) &&
    sameJson(state.claims, applied.claims) &&
    sameJson(state.graphViews, applied.graphViews) &&
    sameJson(state.customEntityTypes, applied.customEntityTypes) &&
    sameJson(state.graph ?? null, applied.graph) &&
    sameJson(state.mindMap ?? null, applied.mindMap) &&
    sameJson(state.links ?? null, applied.links) &&
    sameJson(state.tags ?? null, applied.tags)
  )
}

/**
 * Outcome of restoring the pre-import snapshot.
 *
 * A successful restore also reports whether the snapshot was really cleared.
 * `false` means storage refused the removal, so the backup survives and
 * `describeRecoverySnapshot` will offer it again on the next load — a second
 * restore could then overwrite the corpus the user just restored, plus any
 * edits since. Callers that promise the snapshot no longer exists must branch
 * on `snapshotCleared` rather than assume the success means it.
 */
export type RestoreFromRecoveryResult =
  | { success: true; snapshotCleared: boolean }
  | { success: false; error: string }

/**
 * Restores store state from the recovery snapshot and clears it afterward.
 *
 * The snapshot is the only copy of the corpus the import replaced, so it is
 * cleared ONLY after the restore is known to have landed — and never on a
 * failure path, so a user who is told the restore failed can always retry.
 * The failure conditions are exactly the ones where the corpus on disk is not
 * the restored library (#1327):
 *
 * - the persistence write was rejected, blocked (locked workspace), or its
 *   read-back did not verify;
 * - the persisted record's content does not match the applied corpus — an
 *   unverified write, or a superseding edit landed after the restore;
 * - the record cannot be read back at all.
 */
export const restoreFromRecovery = async (): Promise<RestoreFromRecoveryResult> => {
  // A refused hydration latches the persist writer off for the rest of the page
  // session (ADR 028), so the swap below would be dropped on the way to storage
  // while `clearRecoverySnapshot` deleted the only copy — the user would be told
  // the library came back, then lose it on reload. Refuse instead. The UI also
  // hides the offer in this state; this guard covers any other caller.
  if (isSyncBlocked()) {
    return {
      success: false,
      error: 'This workspace is not saving, so the backup cannot be restored safely. Reload first.',
    }
  }

  // `readRecoverySnapshot` never throws: it distinguishes unreadable storage
  // (do not clear) from unusable bytes (already cleared), and reports both.
  const result = readRecoverySnapshot()
  if (!result.ok) return { success: false, error: result.error }
  const snapshot = result.data.snapshot as ValidatedRecoverySnapshot

  let applied: RestoredCorpus
  try {
    applyRecoverySnapshot(snapshot)
    applied = freezeRestoredCorpus()
  } catch (err) {
    // Applying swaps the corpus in memory and then persists it, so this can
    // throw on a full quota with the store already changed. Do NOT clear: the
    // backup is the only way back, and a retry has to stay possible.
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to apply the recovery snapshot.',
    }
  }

  // Await the persistence write the apply itself triggered — never a second
  // competing write (#1327). `setState` enqueues its persist synchronously, so
  // this observes exactly that write's outcome.
  const write = await whenCanonicalWriteSettles()
  if (!write.ok || !write.verified) {
    return {
      success: false,
      error: write.error ?? 'The restored library could not be saved.',
    }
  }

  // Content verification: the record on disk must BE the corpus we applied.
  // A mismatch here is an unverified write or a superseding edit, and in both
  // cases the snapshot stays restorable.
  const persisted = await readCanonicalPersistedEnvelope()
  if (persisted === null || !sameRestoredCorpus(persisted.state, applied)) {
    return {
      success: false,
      error: 'The restored library could not be verified on disk.',
    }
  }

  // The restore landed and the persisted record verified. Report whether the
  // key is really gone so a caller cannot promise a safety net that is still
  // there (see `consumeRecoverySnapshot`).
  const snapshotCleared = consumeRecoverySnapshot()
  return { success: true, snapshotCleared }
}
