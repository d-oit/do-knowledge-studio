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
import type { ViewId } from './types'
import {
  loadHeldStudioStore,
  recordedEntityIds,
  stateOf,
  stubTestBroadcastChannel,
  stubTestLocks,
  waitForHydration,
  type HeldStudio,
  type StoredCorpusFixture,
} from './hydration-reload-test-helpers'

const ENTITY_IDS = ['reload-entity-a', 'reload-entity-b'] as const
const CLAIM_ID = 'reload-claim'
const FIXTURE: StoredCorpusFixture = { entityIds: ENTITY_IDS, claimId: CLAIM_ID }

type StudioModules = HeldStudio & {
  startViewHashSync: typeof import('./view-hash-sync').startViewHashSync
}

const cleanups: Array<() => Promise<void> | void> = []
let restoreLocks = (): void => {}
let restoreBroadcastChannel = (): void => {}

beforeAll(() => {
  restoreLocks = stubTestLocks()
  restoreBroadcastChannel = stubTestBroadcastChannel()
})

afterAll(() => {
  restoreBroadcastChannel()
  restoreLocks()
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
  const held = await loadHeldStudioStore(storedView, FIXTURE)
  cleanups.push(async () => {
    held.releaseHydration()
    await held.canonical.resetCanonicalStorageForTests()
  })
  const { startViewHashSync } = await import('./view-hash-sync')
  return { ...held, startViewHashSync }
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
