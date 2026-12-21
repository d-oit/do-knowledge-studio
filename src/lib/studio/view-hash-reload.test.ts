import '@/test/fake-idb'
/**
 * View-hash reload must keep the stored canonical corpus (Plan 272).
 *
 * A view hash used to call `setView` before persist hydration finished. That
 * queued a seed-state canonical write over the stored IndexedDB record. These
 * tests hold hydration after its storage read, start hash sync at reload, and
 * prove the stored corpus survives and the deep link still wins after it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StorageValue } from 'zustand/middleware'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import type { ViewId } from './types'

const ENTITY_IDS = ['reload-entity-a', 'reload-entity-b'] as const
const CLAIM_ID = 'reload-claim'

/** Stored envelope with a recognizable two-entity corpus, unlike the 8-entity seed. */
const storedEnvelope = (currentView: ViewId): StorageValue<unknown> => ({
  state: {
    entities: [
      {
        id: ENTITY_IDS[0],
        name: 'Reload Entity A',
        type: 'note',
        description: 'Kept across a view-hash reload',
        content: 'Body A',
        tags: ['imported'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        links: [],
      },
      {
        id: ENTITY_IDS[1],
        name: 'Reload Entity B',
        type: 'concept',
        description: 'Also kept across the reload',
        content: 'Body B',
        tags: ['imported'],
        createdAt: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
        links: [],
      },
    ],
    claims: [
      {
        id: CLAIM_ID,
        entityId: ENTITY_IDS[0],
        statement: 'A stored claim',
        confidence: 0.9,
        verification: 'verified',
        version: 1,
        editHistory: [],
      },
    ],
    chat: [],
    currentView,
    typeFilter: 'all',
    sortBy: 'updated',
    sortDir: 'desc',
    tagQuery: '',
    hasDescriptionOnly: false,
    viewMode: 'grid',
    showAll: false,
    rightPanelOpen: true,
    graph: null,
    mindMap: null,
    links: null,
    tags: null,
    graphViews: [],
    customEntityTypes: [],
    proposals: [],
    savedSearches: [],
  },
  version: CURRENT_SCHEMA_VERSION,
})

type StudioModules = {
  canonical: typeof import('./canonical-storage')
  useStudioStore: typeof import('./store').useStudioStore
  startViewHashSync: typeof import('./view-hash-sync').startViewHashSync
  releaseHydration: () => void
}

const cleanups: Array<() => Promise<void> | void> = []
const previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')

beforeAll(() => {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (
        _name: string,
        _options: unknown,
        callback: () => Promise<unknown>,
      ): Promise<unknown> => callback(),
    },
  })
})

afterAll(() => {
  if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks)
  else Reflect.deleteProperty(navigator, 'locks')
})

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()
    if (cleanup) await cleanup()
  }
  window.history.replaceState(null, '', '/')
  localStorage.clear()
  vi.restoreAllMocks()
})

/**
 * Seeds IndexedDB, then loads fresh store modules with hydration held after
 * its storage read. This is the reload window where the seed write landed.
 */
const loadHeldReload = async (hash: string, storedView: ViewId): Promise<StudioModules> => {
  window.history.replaceState(null, '', hash)
  vi.resetModules()
  const canonical = await import('./canonical-storage')
  expect(await canonical.persistCanonicalEnvelope(storedEnvelope(storedView))).toEqual({
    ok: true,
    verified: true,
    error: null,
  })
  const originalGetItem = canonical.canonicalStudioStorage.getItem.bind(
    canonical.canonicalStudioStorage,
  )
  const readComplete = Promise.withResolvers<void>()
  const releaseHydration = Promise.withResolvers<void>()
  vi.spyOn(canonical.canonicalStudioStorage, 'getItem').mockImplementation(async (name) => {
    const value = await originalGetItem(name)
    readComplete.resolve()
    await releaseHydration.promise
    return value
  })
  const [{ useStudioStore }, { startViewHashSync }] = await Promise.all([
    import('./store'),
    import('./view-hash-sync'),
  ])
  await readComplete.promise
  expect(useStudioStore.persist.hasHydrated()).toBe(false)
  cleanups.push(async () => {
    releaseHydration.resolve()
    await canonical.resetCanonicalStorageForTests()
  })
  return {
    canonical,
    useStudioStore,
    startViewHashSync,
    releaseHydration: () => {
      releaseHydration.resolve()
    },
  }
}

const waitForHydration = (store: StudioModules['useStudioStore']): Promise<void> => {
  if (store.persist.hasHydrated()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const unsubscribe = store.persist.onFinishHydration(() => {
      unsubscribe()
      resolve()
    })
  })
}

const stateOf = (
  value: StorageValue<unknown> | null,
): { entities?: unknown[]; claims?: unknown[]; currentView?: unknown } => {
  const state = value?.state
  if (typeof state !== 'object' || state === null) return {}
  return state as { entities?: unknown[]; claims?: unknown[]; currentView?: unknown }
}

const recordedEntityIds = (value: StorageValue<unknown> | null): unknown[] => {
  const entities = stateOf(value).entities
  if (!Array.isArray(entities)) return []
  return entities.map((entity) =>
    typeof entity === 'object' && entity !== null && 'id' in entity ? entity.id : null,
  )
}

describe('view-hash reload with a stored corpus (Plan 272)', () => {
  it('keeps the stored canonical corpus when reloading at its view hash', async () => {
    const reload = await loadHeldReload('/#/export', 'export')
    const stopSync = reload.startViewHashSync()
    cleanups.push(stopSync)

    // No write may land while hydration is still in progress.
    await reload.canonical.whenCanonicalWriteSettles()
    const beforeHydration = await reload.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(beforeHydration)).toEqual([...ENTITY_IDS])
    expect(stateOf(beforeHydration).claims).toHaveLength(1)

    const hydrated = waitForHydration(reload.useStudioStore)
    reload.releaseHydration()
    await hydrated
    await reload.canonical.whenCanonicalWriteSettles()

    expect(reload.useStudioStore.getState().currentView).toBe('export')
    expect(reload.useStudioStore.getState().entities.map((entity) => entity.id)).toEqual([
      ...ENTITY_IDS,
    ])
    const finalRecord = await reload.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(finalRecord)).toEqual([...ENTITY_IDS])
    expect(stateOf(finalRecord).claims).toHaveLength(1)
    expect(stateOf(finalRecord).currentView).toBe('export')
  })

  it('applies a deep-link hash after hydration without writing seed state first', async () => {
    const reload = await loadHeldReload('/#/graph', 'library')
    const stopSync = reload.startViewHashSync()
    cleanups.push(stopSync)

    await reload.canonical.whenCanonicalWriteSettles()
    const beforeHydration = await reload.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(beforeHydration)).toEqual([...ENTITY_IDS])
    expect(stateOf(beforeHydration).currentView).toBe('library')

    const hydrated = waitForHydration(reload.useStudioStore)
    reload.releaseHydration()
    await hydrated
    await reload.canonical.whenCanonicalWriteSettles()

    expect(reload.useStudioStore.getState().currentView).toBe('graph')
    expect(reload.useStudioStore.getState().entities.map((entity) => entity.id)).toEqual([
      ...ENTITY_IDS,
    ])
    const finalRecord = await reload.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(finalRecord)).toEqual([...ENTITY_IDS])
    expect(stateOf(finalRecord).currentView).toBe('graph')
  })
})
