/**
 * Recovery-snapshot completeness tests (Issue #1332).
 *
 * The snapshot used to omit saved graph views and custom type definitions, so
 * recovering library A after applying backup B combined A's notes with B's
 * views and type definitions — and the synchronous rollback branch omitted
 * graphViews too. These tests pin that both arrays travel with the snapshot,
 * restore explicitly (including empty), and re-sync the runtime type registry.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildRecoverySnapshot,
  persistRecoverySnapshot,
  readRecoverySnapshot,
  restoreFromRecovery,
} from './recovery-helpers'
import { installStoreCoverageHooks, usePersistStorageFailure } from './store-coverage-support'
import { makeEntity } from './test-helpers'
import { getEntityTypeDefs, syncCustomEntityTypes } from './entity-types'
import { toEntityTypeDef } from './custom-types'
import { useStudioStore } from './store'
import type { CustomTypeDef } from './custom-types'
import type { SavedGraphView } from './graph-views'

installStoreCoverageHooks()

const savedView = (id: string, name: string): SavedGraphView => ({
  id,
  name,
  filter: {
    types: [],
    tags: [],
    relations: [],
    verifiedOnly: false,
    minConfidence: 0,
    updatedAfter: null,
    updatedBefore: null,
  },
  layout: 'force',
  focusMode: false,
  viewport: { panX: 0, panY: 0, zoom: 1 },
  query: null,
  createdAt: '2026-01-01T00:00:00.000Z',
})

const typeDef = (id: string, label: string, tone: CustomTypeDef['tone']): CustomTypeDef => ({
  id,
  label,
  tone,
  fields: [],
})

const viewA = savedView('view-a', 'Library A view')
const viewB = savedView('view-b', 'Library B view')
const typeA = typeDef('custom-alpha', 'Alpha', 'saffron')
const typeB = typeDef('custom-beta', 'Beta', 'sky')

/** Installs library A's views/types in the store and the runtime registry. */
const seedLibraryA = (): void => {
  useStudioStore.setState({
    entities: [makeEntity({ id: 'entity-a', name: 'A' })],
    claims: [],
    graphViews: [viewA],
    customEntityTypes: [typeA],
  })
  syncCustomEntityTypes([toEntityTypeDef(typeA)])
}

describe('recovery snapshot completeness', () => {
  beforeEach(() => {
    // resetStore leaves the corpus empty but does not unregister runtime
    // custom types; re-syncing to the (empty) persisted list cleans leftovers.
    syncCustomEntityTypes(useStudioStore.getState().customEntityTypes.map(toEntityTypeDef))
  })

  it('carries graph views and custom type definitions in new snapshots', () => {
    seedLibraryA()

    const outcome = useStudioStore.getState().importWithRollback(
      [makeEntity({ id: 'entity-b', name: 'B' })],
      [],
      { graphViews: [viewB], customEntityTypes: [typeB] },
    )

    expect(outcome.success).toBe(true)
    // The import's own pre-import snapshot carries both arrays.
    const read = readRecoverySnapshot()
    expect(read.ok).toBe(true)
    if (read.ok) {
      expect(read.data.snapshot.graphViews).toEqual([viewA])
      expect(read.data.snapshot.customEntityTypes).toEqual([typeA])
    }
  })

  it('restores saved views, definitions, and the runtime registry', async () => {
    // IndexedDB callbacks need real timers (the suite's fake timers are for
    // TTL math in other suites).
    vi.useRealTimers()
    seedLibraryA()
    expect(persistRecoverySnapshot(buildRecoverySnapshot(useStudioStore.getState()))).toEqual({
      persisted: true,
    })

    // Apply backup B: different views and definitions.
    const outcome = useStudioStore.getState().importWithRollback(
      [makeEntity({ id: 'entity-b', name: 'B' })],
      [],
      { graphViews: [viewB], customEntityTypes: [typeB] },
    )
    expect(outcome.success).toBe(true)
    expect(useStudioStore.getState().graphViews).toEqual([viewB])

    const result = await restoreFromRecovery()
    expect(result).toEqual({ success: true, snapshotCleared: true })

    const state = useStudioStore.getState()
    expect(state.graphViews).toEqual([viewA])
    expect(state.customEntityTypes).toEqual([typeA])
    expect(state.entities.map((entity) => entity.id)).toEqual(['entity-a'])
    // The runtime registry matches the restored definitions.
    expect(getEntityTypeDefs().some((def) => def.id === 'custom-alpha')).toBe(true)
    expect(getEntityTypeDefs().some((def) => def.id === 'custom-beta')).toBe(false)
  })

  it('restores empty views and types explicitly over populated ones', async () => {
    vi.useRealTimers()
    useStudioStore.setState({
      entities: [makeEntity({ id: 'entity-a', name: 'A' })],
      claims: [],
      graphViews: [],
      customEntityTypes: [],
    })
    expect(persistRecoverySnapshot(buildRecoverySnapshot(useStudioStore.getState()))).toEqual({
      persisted: true,
    })

    useStudioStore.getState().importWithRollback(
      [makeEntity({ id: 'entity-b', name: 'B' })],
      [],
      { graphViews: [viewB], customEntityTypes: [typeB] },
    )

    await restoreFromRecovery()

    // No stale B data survives an A-corpus restore.
    expect(useStudioStore.getState().graphViews).toEqual([])
    expect(useStudioStore.getState().customEntityTypes).toEqual([])
    expect(getEntityTypeDefs().some((def) => def.id === 'custom-beta')).toBe(false)
  })

  it('keeps current views and types when a legacy snapshot lacks the keys', async () => {
    vi.useRealTimers()
    useStudioStore.setState({
      entities: [makeEntity({ id: 'entity-b', name: 'B' })],
      claims: [],
      graphViews: [viewB],
      customEntityTypes: [typeB],
    })
    syncCustomEntityTypes([toEntityTypeDef(typeB)])

    // A snapshot written before #1332: no graphViews/customEntityTypes keys.
    const entityA = makeEntity({ id: 'entity-a', name: 'A' })
    localStorage.setItem(
      'do-knowledge-studio-recovery',
      JSON.stringify({
        snapshot: {
          entities: [entityA],
          claims: [],
          entityHistory: [{ entities: [entityA], claims: [] }],
          historyIndex: 0,
        },
        timestamp: Date.now(),
        ttl: 24 * 60 * 60 * 1000,
      }),
    )

    const result = await restoreFromRecovery()

    expect(result).toEqual({ success: true, snapshotCleared: true })
    const state = useStudioStore.getState()
    expect(state.entities.map((entity) => entity.id)).toEqual(['entity-a'])
    // Legacy behavior: fields the snapshot never carried keep their values.
    expect(state.graphViews).toEqual([viewB])
    expect(state.customEntityTypes).toEqual([typeB])
  })

  it('restores graph views in the synchronous rollback after a thrown swap', () => {
    seedLibraryA()

    usePersistStorageFailure(1, new Error('boom'))
    const outcome = useStudioStore.getState().importWithRollback(
      [makeEntity({ id: 'entity-b', name: 'B' })],
      [],
      { graphViews: [viewB], customEntityTypes: [typeB] },
    )

    expect(outcome.success).toBe(false)
    const state = useStudioStore.getState()
    expect(state.graphViews).toEqual([viewA])
    expect(state.customEntityTypes).toEqual([typeA])
    expect(state.entities.map((entity) => entity.id)).toEqual(['entity-a'])
  })
})
