import { expect, vi } from 'vitest'
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import type { ViewId } from './types'

/** Identifiers for the recognizable stored corpus used by reload tests. */
export interface StoredCorpusFixture {
  entityIds: readonly [string, string]
  claimId: string
}

/** Stored envelope with a two-entity / one-claim corpus, unlike the 8-entity seed. */
export const buildStoredEnvelope = (
  currentView: ViewId,
  fixture: StoredCorpusFixture,
  version = CURRENT_SCHEMA_VERSION,
): StorageValue<unknown> => {
  const [firstId, secondId] = fixture.entityIds
  return {
    state: {
      entities: [
        {
          id: firstId,
          name: 'Stored Entity A',
          type: 'note',
          description: 'Kept across a store reload',
          content: 'Body A',
          tags: ['stored'],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          links: [],
        },
        {
          id: secondId,
          name: 'Stored Entity B',
          type: 'concept',
          description: 'Also kept across a store reload',
          content: 'Body B',
          tags: ['stored'],
          createdAt: '2026-01-02T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
          links: [],
        },
      ],
      claims: [
        {
          id: fixture.claimId,
          entityId: firstId,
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
      propertyPredicates: [],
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
    version,
  }
}

/** Stubs navigator.locks to run callbacks inline for a test file; returns restore. */
export const stubTestLocks = (): (() => void) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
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
  return () => {
    if (previous) Object.defineProperty(navigator, 'locks', previous)
    else Reflect.deleteProperty(navigator, 'locks')
  }
}

/**
 * Disables BroadcastChannel for a test file; returns restore.
 *
 * Each fresh store module starts cross-tab sync. A stale instance from an
 * earlier test in the same worker can still hold an open channel, receive this
 * store's broadcast, and write its own state into the current fake IndexedDB.
 * These tests cover single-tab persistence, so no channel is needed.
 */
export const stubTestBroadcastChannel = (): (() => void) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel')
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    writable: true,
    value: undefined,
  })
  return () => {
    if (previous) Object.defineProperty(globalThis, 'BroadcastChannel', previous)
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel')
  }
}

export interface HeldHydrationRead {
  readComplete: Promise<void>
  release: () => void
}

/**
 * Holds the next storage read after it finishes but before the value returns
 * to zustand, keeping the store in its pre-hydration window.
 */
export const holdNextHydrationRead = (storage: PersistStorage<unknown>): HeldHydrationRead => {
  const originalGetItem = storage.getItem.bind(storage)
  const readComplete = Promise.withResolvers<void>()
  const releaseGate = Promise.withResolvers<void>()
  vi.spyOn(storage, 'getItem').mockImplementation(async (name) => {
    const value = await originalGetItem(name)
    readComplete.resolve()
    await releaseGate.promise
    return value
  })
  return { readComplete: readComplete.promise, release: () => releaseGate.resolve() }
}

export interface HeldStudio {
  canonical: typeof import('./canonical-storage')
  useStudioStore: typeof import('./store').useStudioStore
  releaseHydration: () => void
}

/**
 * Seeds IndexedDB, then loads fresh store modules with hydration held after
 * its storage read. This is the startup window where seed-state writes used to
 * land over the stored corpus.
 */
export const loadHeldStudioStore = async (
  storedView: ViewId,
  fixture: StoredCorpusFixture,
  version = CURRENT_SCHEMA_VERSION,
): Promise<HeldStudio> => {
  vi.resetModules()
  const canonical = await import('./canonical-storage')
  await canonical.resetCanonicalStorageForTests()
  expect(
    await canonical.persistCanonicalEnvelope(buildStoredEnvelope(storedView, fixture, version)),
  ).toEqual({ ok: true, verified: true, error: null })
  const hold = holdNextHydrationRead(canonical.canonicalStudioStorage)
  const { useStudioStore } = await import('./store')
  await hold.readComplete
  expect(useStudioStore.persist.hasHydrated()).toBe(false)
  return { canonical, useStudioStore, releaseHydration: hold.release }
}

export const waitForHydration = (store: HeldStudio['useStudioStore']): Promise<void> => {
  if (store.persist.hasHydrated()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const unsubscribe = store.persist.onFinishHydration(() => {
      unsubscribe()
      resolve()
    })
  })
}

interface StoredStateView {
  entities?: unknown[]
  claims?: Array<{
    id?: string
    createdAt?: string
    version?: number
    editHistory?: unknown[]
  }>
  currentView?: unknown
}

export const stateOf = (value: StorageValue<unknown> | null): StoredStateView => {
  const state = value?.state
  if (typeof state !== 'object' || state === null) return {}
  return state as StoredStateView
}

export const recordedEntityIds = (value: StorageValue<unknown> | null): unknown[] => {
  const entities = stateOf(value).entities
  if (!Array.isArray(entities)) return []
  return entities.map((entity) =>
    typeof entity === 'object' && entity !== null && 'id' in entity ? entity.id : null,
  )
}

export const recordedClaimIds = (value: StorageValue<unknown> | null): unknown[] => {
  const claims = stateOf(value).claims
  if (!Array.isArray(claims)) return []
  return claims.map((claim) => claim.id ?? null)
}
