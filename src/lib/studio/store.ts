'use client'

/**
 * Composition root for the studio store (Plan 157 Phase 3).
 *
 * The store's *shape* lives in `store-types.ts` and each concern lives in
 * `./slices/*`, so this module only wires the persist middleware and exports
 * the derived read hooks. Slices receive `StateCreator<StudioState>` and
 * compose through the same `set`/`get` pair, so cross-slice calls (a claim
 * write pushing history) still work without an import cycle.
 */
import { useDeferredValue, useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { search } from '@/lib/search/retrieval'
import type { Entity, Claim } from './types'
import {
  CURRENT_SCHEMA_VERSION,
  STUDIO_STORAGE_KEY,
  hydrateWithOutcome,
  migratePersistedState,
  partializePersistedState,
} from './hydration'
import { quarantinePayload } from './hydration-quarantine'
import {
  beginStoreHydration,
  endStoreHydration,
  getHydrationRefusal,
  recordHydrationRefusal,
} from './hydration-guard'
import {
  canonicalStudioStorage,
  getCanonicalRawEnvelope,
  hasCanonicalStoredEnvelope,
} from './canonical-storage'
import { buildSeedState } from './seed-state'
import type { StudioState } from './store-types'
import { createEntitiesSlice } from './slices/entities-slice'
import { createClaimsSlice } from './slices/claims-slice'
import { createProposalsSlice } from './slices/proposals-slice'
import { createHistorySlice } from './slices/history-slice'
import { createChatSlice } from './slices/chat-slice'
import { createDataSlice } from './slices/data-slice'
import { createGraphViewsSlice } from './slices/graph-views-slice'
import { createSavedSearchesSlice } from './slices/saved-searches-slice'
import { createSyncScopeSlice } from './slices/sync-scope-slice'
import { createDailySlice } from './slices/daily-slice'
import { createCustomTypesSlice } from './slices/custom-types-slice'
import { createUiSlice } from './slices/ui-slice'
import { snapshotCorpus } from './history-snapshot'
import { logger } from '@/lib/logging/logger'
import { syncCustomEntityTypes } from './entity-types'
import { toEntityTypeDef } from './custom-types'
import { sortEntitiesBy, type LibrarySortField } from './library-ordering'

/** Subsystem tag for studio store and persistence logs. */
const log = logger.child({ area: 'store' })

export { readQuarantine, describeQuarantine } from './hydration-quarantine'
export { getHydrationRefusal } from './hydration-guard'
export type { HydrationRefusal } from './hydration-guard'
export type { StudioState, ImportOptions } from './store-types'

/** Why the last hydration attempt refused, or null when it succeeded. */
let lastRejectionReason: string | null = null

/**
 * Reason recorded when the persist chain rejects instead of returning a
 * validation verdict — the stored envelope could not be read at all.
 *
 * Deliberately a fixed string rather than `error.message`: a browser storage
 * exception can carry implementation detail, and the UI renders this verbatim.
 */
const UNREADABLE_ENVELOPE_REASON = 'the stored library could not be read from browser storage'

/**
 * Reads the stored envelope verbatim so it can be preserved in quarantine.
 * The persist `merge` callback receives already-deserialized data, so the
 * original bytes have to be fetched separately.
 */
const readRawEnvelope = (): string | null => {
  const canonical = getCanonicalRawEnvelope()
  if (canonical !== null) {
    return canonical
  }
  if (typeof localStorage === 'undefined') return null
  try {
    return localStorage.getItem(STUDIO_STORAGE_KEY)
  } catch (error) {
    log.error('Failed to read the stored envelope', { error })
    return null
  }
}

/**
 * Whether a validation failure has real data behind it.
 *
 * A first run stores nothing, and zustand still hands `merge` an empty
 * (undefined) payload, which the validator rejects. Blocking persistence then
 * would make a fresh install permanently read-only with no data at risk —
 * there is no envelope to protect. A readable envelope, including one that
 * failed to parse, always counts: unreadable bytes may still be a real
 * library, and an unreadable store is exactly the case that must fail closed.
 */
const hasStoredEnvelope = (): boolean => {
  if (hasCanonicalStoredEnvelope()) return true
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(STUDIO_STORAGE_KEY) !== null
  } catch {
    return true
  }
}

/** Initial state: seed corpus plus a matching single-entry undo baseline. */
const buildInitialState = () => {
  const seed = buildSeedState()
  return {
    ...seed,
    entityHistory: [
      snapshotCorpus(seed.entities, seed.claims, { graph: seed.graph, mindMap: seed.mindMap, links: seed.links }),
    ],
    historyIndex: 0,
  }
}

/** Primary Zustand store for the knowledge studio with persistence and undo/redo. */
// Arm the pre-hydration write gate before persist starts its async read inside
// `create`, so no startup caller can write seed state over the stored corpus.
beginStoreHydration()
export const useStudioStore = create<StudioState>()(
  persist(
    (set, get) => ({
      // Slices first, seed last. A slice must not carry initial values for
      // data fields the seed owns — anything it declares is applied AFTER
      // and silently overwrites the seed. The chat slice's `chat: []` did
      // exactly that: the chat was empty on first load and "Clear chat
      // history" stayed disabled, failing e2e/chat-a11y.spec.ts.
      ...createUiSlice(set, get),
      ...createEntitiesSlice(set, get),
      ...createClaimsSlice(set, get),
      ...createDailySlice(set, get),
      ...createCustomTypesSlice(set, get),
      ...createProposalsSlice(set, get),
      ...createHistorySlice(set, get),
      ...createChatSlice(set, get),
      ...createDataSlice(set, get),
      ...createGraphViewsSlice(set, get),
      ...createSavedSearchesSlice(set, get),
      ...createSyncScopeSlice(set, get),
      ...buildInitialState(),
    }),
    {
      name: STUDIO_STORAGE_KEY,
      version: CURRENT_SCHEMA_VERSION,
      storage: canonicalStudioStorage,
      // Hydration pipeline lives in ./hydration — validation runs on EVERY
      // load (not just version mismatches), corrupt payloads are discarded
      // in favor of current state, and undo history is rebased onto the
      // hydrated corpus. Ephemeral fields (searchQuery, selection, palette)
      // stay out of localStorage so keystrokes never serialize the corpus.
      partialize: partializePersistedState,
      // Both hooks report a refusal through a return value rather than a
      // throw. A throw inside this promise chain lands in zustand's terminal
      // catch, which skips the branch that sets `hasHydrated` — the store
      // would then never finish hydrating and the user would see a silently
      // broken app with no idea their data is at risk. Plan 158 P0-3.
      // `migrate` must return the BARE migrated state: zustand passes that
      // value straight into `merge`, so returning a wrapper object here would
      // hand `merge` a shape the envelope schema rejects.
      //
      // On refusal, return the input UNCHANGED so `merge` still sees a
      // well-formed payload to reject, and quarantine the bytes separately.
      //
      // The stored envelope is NOT preserved by this return: zustand treats
      // any non-Promise value as "migrated" and calls setItem() as soon as
      // this callback returns, before `merge` runs. `recordHydrationRefusal`
      // latches the guarded storage's write block synchronously, BEFORE that
      // setItem happens, so the refused bytes stay in the live key. The
      // quarantine copy is a second, downloadable copy the store never
      // writes. See plans/ADRs/028 and ./hydration-guard.
      migrate: (persisted: unknown, version: number): unknown => {
        const outcome = migratePersistedState(persisted, version)
        if (!outcome.ok) {
          lastRejectionReason = outcome.reason
          const raw = readRawEnvelope()
          const preserved = quarantinePayload(outcome.reason, raw)
          // Recorded BEFORE returning: zustand calls setItem synchronously
          // once this returns, and that write must be dropped. `preserved` is
          // false whenever no copy of these exact bytes exists — an unreadable
          // envelope counts, because "nothing was stored" is not a safe copy.
          recordHydrationRefusal(outcome.reason, raw, preserved)
          if (!preserved) {
            // Quarantine failed (payload over the size cap, storage rejected
            // the write, or a different payload already occupies the key).
            // The loss must be loud, and writes are now blocked so the refused
            // bytes stay in the live key rather than being replaced by seed.
            log.warn(
              'Studio could not preserve a rejected library payload; persistence ' +
                'is blocked for this page so the original bytes survive. Edits in ' +
                'this session will NOT be saved — download the raw copy instead.',
            )
          }
          return persisted
        }
        return outcome.state
      },
      // Contextual wrapper pins zustand's store generic — the bare generic
      // helper leaks its type parameter into persist's inference.
      merge: (persistedState: unknown, currentState: StudioState) => {
        try {
          // `migrate` refuses (future version, no safe path) by returning the
          // input unchanged. Accepting it would hydrate a payload written by a
          // newer build, so treat any refusal as fatal for this attempt and
          // keep the store on seed data. The migrate hook already recorded the
          // refusal and blocked persistence before it returned, so reaching
          // this point means nothing further needs recording here.
          if (lastRejectionReason !== null) {
            const reason = lastRejectionReason
            lastRejectionReason = null
            log.warn('Studio hydration refused', { reason })
            return currentState
          }
          const outcome = hydrateWithOutcome(persistedState, currentState)
          if (!outcome.ok) {
            // A first run has no envelope, so there is nothing to preserve and
            // nothing at risk. Treat it as a normal empty load rather than a
            // refusal, or a fresh install would be permanently read-only.
            if (!hasStoredEnvelope()) {
              return currentState
            }
            // Reachable without any version delta: same-version reloads skip
            // `migrate` entirely, so validation is the only gate. This branch
            // must fail closed on its own — it is the only gate in that case.
            const raw = readRawEnvelope()
            const preserved = quarantinePayload(outcome.reason, raw)
            recordHydrationRefusal(outcome.reason, raw, preserved)
            if (!preserved) {
              log.warn(
                'Studio could not preserve a rejected library payload; persistence ' +
                  'is blocked for this page so the original bytes survive. Edits in ' +
                  'this session will NOT be saved — download the raw copy instead.',
              )
            }
            return currentState
          }
          return outcome.state
        } finally {
          // The stored state (or a refusal latch) is now in place. Releasing
          // here, before returning to zustand, still blocks every startup
          // write, while letting hydration's own post-migration write pass and
          // allowing the first post-hydration edit to persist.
          endStoreHydration()
        }
      },
      // The documented channel for reporting a hydration problem, so a
      // refused payload is visible rather than a silent downgrade to demo data.
      //
      // A rejected persist chain is NOT the same failure as a validation
      // refusal: there is no verdict because the envelope could not be READ at
      // all (site data blocked, SecurityError, storage unavailable). Without
      // the guard below that case is fail-OPEN — the store keeps seed state
      // and the very next `setState` writes it over the unread envelope, which
      // is the original data-loss bug in a different disguise. Nothing was
      // readable, so no copy can be offered and `preserved` stays false; the
      // UI then says the session's edits are not saved.
      //
      // Only recorded when no refusal exists yet: a refusal that already ran
      // made a stronger claim (it preserved bytes), and downgrading it here
      // would hide a copy that does exist.
      onRehydrateStorage: () => (_state, error) => {
        // A rejected read chain skips `merge`; release the write gate so the
        // refusal recorded below is the one protection that stays active.
        endStoreHydration()
        // Register persisted custom types before any view renders a badge, so
        // a reload keeps the labels and colours the user defined.
        syncCustomEntityTypes(useStudioStore.getState().customEntityTypes.map(toEntityTypeDef))
        if (!error) return
        log.warn('Studio hydration failed', { error })
        if (getHydrationRefusal() !== null) return
        // Preserve whatever bytes could be read. An encrypted workspace caches
        // ciphertext, so the copy is safe to keep and offer for download; a
        // blocked read returns null and the refusal then truthfully says no
        // copy exists. Quarantine itself refuses plaintext while encryption is
        // enabled (ADR 048 §5), so this can never leak a readable corpus.
        const raw = readRawEnvelope()
        // `quarantinePayload(null)` means "nothing to preserve"; for the refusal
        // flag that is the same as "no copy exists", so require real bytes.
        const preserved = raw !== null && quarantinePayload(UNREADABLE_ENVELOPE_REASON, raw)
        recordHydrationRefusal(UNREADABLE_ENVELOPE_REASON, raw, preserved)
      },
    },
  ),
)

// Later rehydrates (for example workspace unlock) arm the same write gate.
useStudioStore.persist.onHydrate(beginStoreHydration)

// `clearStorage` cancels an in-flight hydration without calling any hydration
// hook; release the gate so a canceled load cannot block writes for the page.
const clearPersistStorage = useStudioStore.persist.clearStorage
useStudioStore.persist.clearStorage = () => {
  endStoreHydration()
  clearPersistStorage()
}

/** Minimum result capacity for BM25-ranked Library queries (covers the full corpus). */
const MIN_SEARCH_CAPACITY = 100

/** Deduplicated entities from BM25 results, retaining relevance order. */
// skipcq: JS-R1005 -- BM25 ranking helper complexity is intentional and covered by tests
const rankEntitiesByQuery = (entities: Entity[], claims: Claim[], query: string): Entity[] => {
  const results = search(
    entities,
    claims,
    query,
    Math.max(entities.length + claims.length, MIN_SEARCH_CAPACITY),
  )
  const entityMap = new Map(entities.map((entity) => [entity.id, entity]))
  const matched: Entity[] = []
  const seen = new Set<string>()
  for (const result of results) {
    const entityId = result.type === 'entity' ? result.id : result.entityId
    if (entityId === undefined || seen.has(entityId)) {
      continue
    }
    seen.add(entityId)
    const entity = entityMap.get(entityId)
    if (entity) {
      matched.push(entity)
    }
  }
  return matched
}

/** Returns entities filtered by type and search query. When a search query is active,
 * results keep their BM25 relevance order, highest first, regardless of the
 * direction control; passing `searchSortField` sorts the returned matches by
 * that field instead (#1337). With no query, entities are sorted by the active
 * browse criteria (sortBy/sortDir).
 * Uses BM25 retrieval across entities and claims when a search query is present, unifying
 * relevance semantics with Chat/AI and right-panel ranked mode.
 *
 * The query is read through `useDeferredValue`: ranking is synchronous CPU work, so a
 * keystroke renders immediately against the previous query and the ranked list catches up
 * one frame later instead of blocking the input on a large corpus. The mobile drawer
 * search tab renders the same panel, so both paths converge through this one hook. */
export const useFilteredEntities = (searchSortField?: LibrarySortField): Entity[] => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const searchQuery = useStudioStore((s) => s.searchQuery)
  const typeFilter = useStudioStore((s) => s.typeFilter)
  const sortBy = useStudioStore((s) => s.sortBy)
  const sortDir = useStudioStore((s) => s.sortDir)
  const deferredQuery = useDeferredValue(searchQuery)

  return useMemo(() => {
    const query = deferredQuery.trim()
    let list = query === '' ? entities : rankEntitiesByQuery(entities, claims, query)

    if (typeFilter !== 'all') {
      list = list.filter((entity) => entity.type === typeFilter)
    }

    // No search query: apply the selected sort field and direction.
    // Active query: relevance order, highest first — the direction control
    // must not invert it. An explicit field sort orders the matches instead.
    if (query === '') {
      return sortEntitiesBy(list, sortBy, sortDir)
    }
    if (searchSortField === undefined) return list
    return sortEntitiesBy(list, searchSortField, sortDir)
  }, [entities, claims, deferredQuery, typeFilter, sortBy, sortDir, searchSortField])
}

/** How many recently updated entities the home dashboard surfaces. */
export const RECENT_ENTITIES_LIMIT = 5

/** Computes library statistics: entity counts by type, claim totals, and recent items. */
export const useStats = () => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)

  return useMemo(() => {
    const byType = entities.reduce(
      (acc, e) => {
        acc[e.type] = (acc[e.type] || 0) + 1
        return acc
      },
      {} as Record<string, number>,
    )
    const verified = claims.filter((c) => c.verification === 'verified').length
    const recent = [...entities]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, RECENT_ENTITIES_LIMIT)
    return {
      total: entities.length,
      claims: claims.length,
      verified,
      byType,
      recent,
    }
  }, [entities, claims])
}

// Auto-start cross-tab store coordination when running in browser environments.
// The dynamic import keeps the store<->cross-tab module graph acyclic: cross-tab.ts
// reads this store at module scope, so a static import here would re-enter this
// module mid-evaluation and let cross-tab's module-scoped bindings stay in the
// temporal dead zone whenever cross-tab is the entry module. Deferring with a
// promise also guarantees every module body has evaluated before listeners attach.
if (typeof window !== 'undefined') {
  // skipcq: JS-0098 -- void is required for Codacy no-floating-promises on fire-and-forget import
  void import('./cross-tab')
    .then(({ initCrossTabSync }) => {
      // A refused hydration leaves a seed workspace that never held the
      // user's corpus. Broadcasting it would rewrite every other tab's real
      // library with the demo set, and accepting inbound updates would merge
      // that seed state into it. Cross-tab sync stays off until a page load
      // actually validates an envelope.
      if (getHydrationRefusal() !== null) {
        log.warn(
          'Studio cross-tab sync is disabled: your stored library could not be ' +
            'loaded, so this temporary workspace will not be shared or published.',
        )
        return undefined
      }
      return initCrossTabSync()
    })
    .catch((error: unknown) => {
      log.error('Failed to start cross-tab store coordination', { error })
    })
}
