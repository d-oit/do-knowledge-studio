import '@/test/fake-idb'
/**
 * Pre-hydration canonical writes are refused at the persistence layer.
 *
 * Plan 272 fixed view-hash sync, but any startup caller acting on seed state
 * before persist hydration finishes could still enqueue a seed-state write over
 * the stored corpus. These tests hold hydration after its storage read, trigger
 * a store write while hydration is pending, and prove the stored corpus
 * survives. After hydration finishes, writes land again.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import {
  holdNextHydrationRead,
  loadHeldStudioStore,
  recordedClaimIds,
  recordedEntityIds,
  stateOf,
  stubTestBroadcastChannel,
  stubTestLocks,
  waitForHydration,
  type StoredCorpusFixture,
} from './hydration-reload-test-helpers'

const FIXTURE: StoredCorpusFixture = {
  entityIds: ['hydrated-entity-a', 'hydrated-entity-b'],
  claimId: 'hydrated-claim',
}
const SUCCESS = { ok: true, verified: true, error: null }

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
  localStorage.clear()
  vi.restoreAllMocks()
})

const pushHeldCleanup = (held: Awaited<ReturnType<typeof loadHeldStudioStore>>): void => {
  cleanups.push(async () => {
    held.releaseHydration()
    await held.canonical.resetCanonicalStorageForTests()
  })
}

describe('pre-hydration canonical write guard', () => {
  it('refuses a startup caller write before hydration and keeps the stored corpus', async () => {
    const held = await loadHeldStudioStore('library', FIXTURE)
    pushHeldCleanup(held)

    // A startup caller acts on seed state before persist finishes hydrating.
    held.useStudioStore.getState().setView('export')
    expect(await held.canonical.whenCanonicalWriteSettles()).toEqual({
      ok: false,
      verified: false,
      error: held.canonical.HYDRATION_PENDING_WRITE_ERROR,
    })

    const whilePending = await held.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(whilePending)).toEqual([...FIXTURE.entityIds])
    expect(recordedClaimIds(whilePending)).toEqual([FIXTURE.claimId])
    expect(stateOf(whilePending).currentView).toBe('library')

    const hydrated = waitForHydration(held.useStudioStore)
    held.releaseHydration()
    await hydrated

    // Hydration installed the stored corpus; the pre-hydration view edit lost
    // to it, as seed state must never win over stored data.
    expect(held.useStudioStore.getState().entities.map((entity) => entity.id)).toEqual([
      ...FIXTURE.entityIds,
    ])
    expect(held.useStudioStore.getState().currentView).toBe('library')

    // Once hydration finishes, normal writes land and keep the stored corpus.
    held.useStudioStore.getState().setView('graph')
    expect(await held.canonical.whenCanonicalWriteSettles()).toEqual(SUCCESS)
    const finalRecord = await held.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(finalRecord)).toEqual([...FIXTURE.entityIds])
    expect(recordedClaimIds(finalRecord)).toEqual([FIXTURE.claimId])
    expect(stateOf(finalRecord).currentView).toBe('graph')
  })

  it('refuses writes until a manual rehydrate finishes', async () => {
    const held = await loadHeldStudioStore('library', FIXTURE)
    pushHeldCleanup(held)

    const hydrated = waitForHydration(held.useStudioStore)
    held.releaseHydration()
    await hydrated
    // Drop the initial read hold before wrapping getItem again; two nested
    // spies on the same method would call each other.
    vi.restoreAllMocks()

    const hold = holdNextHydrationRead(held.canonical.canonicalStudioStorage)
    cleanups.push(() => hold.release())
    const rehydrating = held.useStudioStore.persist.rehydrate()
    await hold.readComplete
    expect(held.useStudioStore.persist.hasHydrated()).toBe(false)

    held.useStudioStore.getState().setView('graph')
    expect(await held.canonical.whenCanonicalWriteSettles()).toEqual({
      ok: false,
      verified: false,
      error: held.canonical.HYDRATION_PENDING_WRITE_ERROR,
    })
    const whilePending = await held.canonical.readCanonicalEnvelope()
    expect(recordedEntityIds(whilePending)).toEqual([...FIXTURE.entityIds])
    expect(recordedClaimIds(whilePending)).toEqual([FIXTURE.claimId])
    expect(stateOf(whilePending).currentView).toBe('library')

    hold.release()
    await rehydrating
    expect(held.useStudioStore.getState().currentView).toBe('library')
    expect(held.useStudioStore.getState().entities.map((entity) => entity.id)).toEqual([
      ...FIXTURE.entityIds,
    ])

    held.useStudioStore.getState().setView('graph')
    expect(await held.canonical.whenCanonicalWriteSettles()).toEqual(SUCCESS)
    const finalRecord = await held.canonical.readCanonicalEnvelope()
    expect(stateOf(finalRecord).currentView).toBe('graph')
  })

  it('persists a migrated envelope at the current schema version after hydration', async () => {
    const held = await loadHeldStudioStore('library', FIXTURE, 1)
    pushHeldCleanup(held)

    const hydrated = waitForHydration(held.useStudioStore)
    held.releaseHydration()
    await hydrated
    expect(await held.canonical.whenCanonicalWriteSettles()).toEqual(SUCCESS)

    const migrated = await held.canonical.readCanonicalEnvelope()
    expect(migrated?.version).toBe(CURRENT_SCHEMA_VERSION)
    expect(recordedEntityIds(migrated)).toEqual([...FIXTURE.entityIds])
    expect(recordedClaimIds(migrated)).toEqual([FIXTURE.claimId])
    expect(stateOf(migrated).claims?.[0]?.createdAt).toEqual(expect.any(String))
    expect(stateOf(migrated).claims?.[0]?.version).toBe(1)
    expect(stateOf(migrated).claims?.[0]?.editHistory).toEqual([])
    expect(held.useStudioStore.getState().claims[0]?.createdAt).toBeDefined()
  })

  it('releases the gate when clearStorage cancels an in-flight hydration', async () => {
    const held = await loadHeldStudioStore('library', FIXTURE)
    pushHeldCleanup(held)

    const guard = await import('./hydration-guard')
    expect(guard.isStoreHydrationPending()).toBe(true)
    held.useStudioStore.persist.clearStorage()
    expect(guard.isStoreHydrationPending()).toBe(false)
  })
})
