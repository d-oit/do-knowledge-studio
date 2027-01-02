// skipcq: JS-R1005 -- hydration sanitizer complexity is intentional for Zod validation
/**
 * Persistence hydration pipeline (ADR 028 §4).
 *
 * Every byte entering the store from localStorage passes through
 * {@link mergeHydratedState}, which validates the payload against the Zod
 * envelope schema regardless of whether the persist middleware invoked a
 * migration. Corrupt payloads are discarded in favor of the current
 * (seed) state — raw input is never allowed into the store, and undo
 * history is rebased onto the freshly hydrated corpus so the first edit
 * after a reload cannot revert user data to demo seeds.
 *
 * @see plans/ADRs/028-validated-recoverable-local-data-boundaries.md
 * @see plans/131-goap-swarm-improvement-audit-2026-08-22.md (G1)
 */

import type { Claim, Entity, ChatMessage, ViewId, AnyEntityType } from './types'
import { validatePersistedState } from './schema'
import type { ValidatedGraph, ValidatedMindMap, ValidatedLink, ValidatedTag } from './schema'
import { CURRENT_SCHEMA_VERSION, runMigrations } from './migrations'
import { pruneDanglingCanvasRefs } from './canvas-refs'
import { snapshotCorpus, type HistorySnapshot } from './history-snapshot'
import type { SavedGraphView } from './graph-views'
import type { CustomTypeDef } from './custom-types'
import type { SavedSearch } from './saved-searches'
import type { PropertyPredicate } from './property-predicates'
import type { SynthesisProposal } from '@/lib/synthesis/types'

/** localStorage key holding the studio persistence envelope. */
export const STUDIO_STORAGE_KEY = 'do-knowledge-studio-store'

/** Durable state keys written to localStorage; everything else is session-scoped. */
export const PERSISTED_KEYS = [
  'entities',
  'claims',
  'chat',
  'currentView',
  'typeFilter',
  'sortBy',
  'sortDir',
  'tagQuery',
  'hasDescriptionOnly',
  'propertyPredicates',
  'viewMode',
  'showAll',
  'rightPanelOpen',
  'graph',
  'mindMap',
  'links',
  'tags',
  'graphViews',
  'customEntityTypes',
  'proposals',
  'savedSearches',
] as const

/** Structural subset of StudioState that is persisted across sessions. */
interface PersistedSlice {
  entities: Entity[]
  claims: Claim[]
  chat: ChatMessage[]
  currentView: ViewId
  typeFilter: AnyEntityType | 'all'
  sortBy: 'name' | 'created' | 'updated'
  sortDir: 'asc' | 'desc'
  tagQuery: string
  hasDescriptionOnly: boolean
  propertyPredicates: PropertyPredicate[]
  viewMode: 'grid' | 'list'
  showAll: boolean
  rightPanelOpen: boolean
  graph?: ValidatedGraph | null
  mindMap?: ValidatedMindMap | null
  links?: ValidatedLink[] | null
  tags?: ValidatedTag[] | null
  graphViews: SavedGraphView[]
  customEntityTypes: CustomTypeDef[]
  proposals: SynthesisProposal[]
  /** Named filter collections (ADR 060); always materialized by hydration. */
  savedSearches: SavedSearch[]
}

/** Fields the hydration merger must understand to keep undo coherent. */
interface HistoryFields {
  entityHistory: HistorySnapshot[]
  historyIndex: number
}

/** Any state shape the hydration functions can operate on. */
export type HydratableState = PersistedSlice & HistoryFields

/** Verdict returned when inspecting an incoming persistence payload. */
export interface SanitizeVerdict {
  ok: boolean
  data: Partial<PersistedSlice>
  reason?: string
}

/**
 * Validates an incoming payload from localStorage against the envelope schema.
 *
 * Returns `ok: true` with the parsed slice when every record is trustworthy;
 * otherwise explains why the payload must be dropped. Never throws.
 */
export const sanitizeHydration = (persisted: unknown): SanitizeVerdict => {
  if (!persisted || typeof persisted !== 'object' || Array.isArray(persisted)) {
    return { ok: false, data: {}, reason: 'payload is not an object' }
  }
  const result = validatePersistedState(persisted)
  if (result.success) {
    // The envelope's bookkeeping version is middleware metadata, not state.
    const { version: _envelopeVersion, ...slice } = result.data
    return { ok: true, data: slice }
  }
  const first = result.errors[0]
  return {
    ok: false,
    data: {},
    reason: first ? `${first.path || '(root)'}: ${first.message}` : 'schema mismatch',
  }
}

/**
 * Runs versioned migrations using the envelope version supplied by the
 * persist middleware.
 *
 * Returns a {@link MigrationOutcome} rather than throwing. The persist
 * `migrate` callback sits in the same promise chain as `merge`, so a throw
 * here has the same consequence: it skips the branch that sets `hasHydrated`
 * and the rejection becomes invisible. Reporting through the return value
 * lets the store finish hydrating and tell the user what happened
 * (Plan 158 P0-3).
 */
export const migratePersistedState = (
  persistedState: unknown,
  version: number,
): MigrationOutcome => {
  // runMigrations operates on a deliberately loose legacy shape (older
  // envelopes predate the strict slice types). hydrateWithOutcome validates
  // the result against the Zod envelope before anything reaches runtime
  // state, so this boundary assertion cannot smuggle bad data through.
  const migrated = runMigrations(persistedState, version)
  if (!migrated) {
    return { ok: false, reason: `no safe migration from version ${version}` }
  }
  return { ok: true, state: migrated as PersistedSlice }
}

/**
 * Result of a migration attempt.
 *
 * `ok: true` carries the migrated slice — or, on the refusal path, the input
 * unchanged. The store returns that unchanged value to zustand deliberately:
 * zustand treats any non-Promise return from `migrate` as "migrated" and
 * calls `setItem()`, so echoing the input keeps the bytes on disk identical
 * instead of replacing them with seed data.
 */
export type MigrationOutcome =
  | { ok: true; state: PersistedSlice }
  | { ok: false; reason: string }

/**
 * Picks the durable keys from live state. Ephemeral high-frequency fields
 * (search query, selection, palette flags) stay out of localStorage so
 * typing never serializes the whole corpus.
 */
export const partializePersistedState = (state: PersistedSlice): Partial<PersistedSlice> => ({
  entities: state.entities,
  claims: state.claims,
  chat: state.chat,
  currentView: state.currentView,
  typeFilter: state.typeFilter,
  sortBy: state.sortBy,
  sortDir: state.sortDir,
  tagQuery: state.tagQuery,
  hasDescriptionOnly: state.hasDescriptionOnly,
  propertyPredicates: state.propertyPredicates,
  viewMode: state.viewMode,
  showAll: state.showAll,
  rightPanelOpen: state.rightPanelOpen,
  graph: state.graph ?? null,
  mindMap: state.mindMap ?? null,
  links: state.links ?? null,
  tags: state.tags ?? null,
  graphViews: state.graphViews,
  customEntityTypes: state.customEntityTypes,
  proposals: state.proposals,
  savedSearches: state.savedSearches,
})

/**
 * Picks the cross-tab synced subset of persisted state (plan 264 #8).
 *
 * Field ownership is explicit: the corpus (entities, claims), canvas
 * (graph, mindMap, links, tags) and shared lists (savedSearches, graphViews,
 * customEntityTypes) are broadcast and merge-applied on receive. Everything
 * else that `partializePersistedState` persists for reload — chat,
 * proposals, currentView, typeFilter, sortBy, sortDir, tagQuery,
 * hasDescriptionOnly, propertyPredicates, viewMode, showAll, rightPanelOpen —
 * is tab-local:
 * chat is this tab's conversation, proposals are this tab's pending review
 * decisions, and the view fields are per-tab UI state. Broadcasting them
 * would pay serialization cost for data the receiving tab deliberately
 * ignores, and a stale whole-state save could clobber a peer's local view.
 */
export const partializeCrossTabState = (state: PersistedSlice): Partial<PersistedSlice> => ({
  entities: state.entities,
  claims: state.claims,
  graph: state.graph ?? null,
  mindMap: state.mindMap ?? null,
  links: state.links ?? null,
  tags: state.tags ?? null,
  graphViews: state.graphViews,
  customEntityTypes: state.customEntityTypes,
  savedSearches: state.savedSearches,
})

/**
 * Maps the cross-tab `null` "cleared" sentinel back to `undefined` at the
 * store boundary: peers exchange `null`, runtime state uses `undefined`.
 */
const normalizeCanvasNulls = (data: Partial<PersistedSlice>): Partial<PersistedSlice> => {
  const next = { ...data }
  if (next.graph === null) next.graph = undefined
  if (next.mindMap === null) next.mindMap = undefined
  if (next.links === null) next.links = undefined
  if (next.tags === null) next.tags = undefined
  return next
}

/**
 * Single enforcement point for every hydration path (same-version reloads
 * included — zustand only calls `migrate` on version mismatches).
 *
 * Valid payloads replace matching fields and rebase the undo baseline onto
 * the hydrated corpus. A rejected payload does **not** throw: the persist
 * `merge` callback has no documented error channel, and a throw lands in
 * zustand's terminal `.catch`, skipping the branch that sets `hasHydrated` and
 * leaving the store un-hydrated for the life of the page. The caller receives
 * a {@link HydrationOutcome} and reports the rejection through
 * `onRehydrateStorage`, preserving the raw bytes in quarantine so the next
 * store write cannot destroy them (Plan 158 P0-3).
 */
export const hydrateWithOutcome = <S extends HydratableState>(
  persisted: unknown,
  current: S,
): HydrationOutcome<S> => {
  const verdict = sanitizeHydration(persisted)
  if (!verdict.ok) {
    return { ok: false, reason: verdict.reason ?? 'invalid payload' }
  }
  const merged: S = { ...current, ...normalizeCanvasNulls(verdict.data) }
  const canvas = pruneDanglingCanvasRefs(
    {
      graph: merged.graph ?? undefined,
      mindMap: merged.mindMap ?? undefined,
      links: merged.links ?? undefined,
    },
    new Set(merged.entities.map((entity) => entity.id)),
  )
  // Older persisted envelopes may contain references the store cannot resolve.
  // Prune once before writing both runtime state and its undo baseline.
  // The first edit after a reload must undo back to the loaded corpus,
  // never to the in-memory seed snapshot that initialized history. The
  // baseline carries claims and canvas too, so the first undo restores the
  // full corpus and its view data.
  return {
    ok: true,
    state: {
      ...merged,
      // Envelopes written before collections existed carry no field; the
      // runtime slice is always a materialized list (ADR 060).
      savedSearches: merged.savedSearches ?? [],
      graph: canvas.graph,
      mindMap: canvas.mindMap,
      links: canvas.links,
      entityHistory: [snapshotCorpus(merged.entities, merged.claims, canvas)],
      historyIndex: 0,
    },
  }
}

/** Result of a hydration attempt: merged state, or the refusal reason. */
export type HydrationOutcome<S> =
  | { ok: true; state: S }
  | { ok: false; reason: string }

/** Current envelope version, re-exported for the persist options wiring. */
export { CURRENT_SCHEMA_VERSION }

/** Entity count of a stored value, used to verify an unlock actually reloaded it. */
export const countPersistedEntities = (value: unknown): number => {
  const state = (value as { state?: { entities?: unknown[] } } | null)?.state
  return Array.isArray(state?.entities) ? state.entities.length : 0
}
