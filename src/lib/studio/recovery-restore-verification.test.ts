/**
 * Verified restore tests (Issue #1327).
 *
 * The old restore cleared the only pre-import copy after a synchronous check
 * that read the legacy key or compared live entity COUNTS — two libraries with
 * equal counts verified, and the snapshot was consumed before the canonical
 * write had even landed. These tests pin the async restore: the snapshot
 * survives until the restore's own write completes AND the persisted record's
 * content is the corpus that was applied.
 */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  persistRecoverySnapshot,
  restoreFromRecovery,
  type RecoverySnapshot,
} from './recovery-helpers'
import {
  canonicalStudioStorage,
  persistCanonicalEnvelope,
  readCanonicalEnvelope,
  resetCanonicalStorageForTests,
} from './canonical-storage'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import { useStudioStore } from './store'
import type { Claim, Entity } from './types'

const RECOVERY_KEY = 'do-knowledge-studio-recovery'

/** Deferral control for the canonical write (see the module mock below). */
const idbControl = vi.hoisted(() => ({ pending: Promise.resolve() }))

vi.mock('./canonical-storage-idb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./canonical-storage-idb')>()
  return {
    ...actual,
    writeIndexedRawRecord: (value: unknown, allowMismatch?: boolean) =>
      idbControl.pending.then(() => actual.writeIndexedRawRecord(value, allowMismatch)),
  }
})

const makeEntity = (id: string, name: string): Entity => ({
  id,
  name,
  type: 'concept',
  description: '',
  content: '',
  tags: [],
  links: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const makeClaim = (id: string, entityId: string, statement: string): Claim => ({
  id,
  entityId,
  statement,
  confidence: 0.9,
  verification: 'unverified',
  version: 1,
  editHistory: [],
})

const snapshotFor = (entities: Entity[], claims: Claim[] = []): RecoverySnapshot => ({
  entities,
  claims,
  entityHistory: [{ entities, claims }],
  historyIndex: 0,
  graph: undefined,
  mindMap: undefined,
  links: undefined,
  tags: undefined,
})

/** A full persisted envelope holding a DIFFERENT library. */
const envelopeFor = (entities: Entity[], claims: Claim[] = []): StorageValueOf => ({
  state: {
    entities,
    claims,
    chat: [],
    currentView: 'library',
    graph: null,
    mindMap: null,
    links: null,
    tags: null,
    graphViews: [],
    customEntityTypes: [],
    proposals: [],
  },
  version: CURRENT_SCHEMA_VERSION,
})

type StorageValueOf = { state: Record<string, unknown>; version: number }

/**
 * Makes the persist middleware write library B while the restore applied A:
 * the write itself verifies (B read back matches B written), so only the
 * record-content check can catch that disk is not the restored corpus.
 */
const swapPersistedCorpusTo = (entities: Entity[], claims: Claim[]): void => {
  vi.spyOn(canonicalStudioStorage, 'setItem').mockImplementation(async (_name, value) => {
    const record = value as StorageValueOf
    await persistCanonicalEnvelope({
      ...record,
      state: { ...record.state, entities, claims },
    })
  })
}

describe('restoreFromRecovery verification', () => {
  beforeEach(async () => {
    localStorage.clear()
    idbControl.pending = Promise.resolve()
    vi.restoreAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await resetCanonicalStorageForTests()
  })

  it('keeps the recovery key intact until the deferred write completes', async () => {
    persistRecoverySnapshot(snapshotFor([makeEntity('a-1', 'A')]))

    let release!: () => void
    idbControl.pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const restoring = restoreFromRecovery()
    // Give the apply's persist write time to reach the deferred IDB write.
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The only pre-import copy must still be there while the write is in
    // flight — clearing before verified completion is the bug (#1327).
    expect(localStorage.getItem(RECOVERY_KEY)).not.toBeNull()

    release()
    await expect(restoring).resolves.toEqual({ success: true, snapshotCleared: true })
    expect(localStorage.getItem(RECOVERY_KEY)).toBeNull()
    expect((await readCanonicalEnvelope())?.state).toMatchObject({ entities: [expect.objectContaining({ id: 'a-1' })] })
  })

  it('rejects a persisted record whose content differs from the applied corpus', async () => {
    // The canonical record first holds library B: equal entity count, but a
    // different id, changed text, and an extra claim. The restore's write is
    // swapped to write B again — the old count-based check would have accepted
    // that as success and consumed the snapshot.
    const libraryB = {
      entities: [makeEntity('b-1', 'B — different id, same count')],
      claims: [makeClaim('b-claim-1', 'b-1', 'A claim library A never had')],
    }
    await persistCanonicalEnvelope(envelopeFor(libraryB.entities, libraryB.claims))
    persistRecoverySnapshot(snapshotFor([makeEntity('a-1', 'A')], [makeClaim('a-claim-1', 'a-1', 'A claim')]))

    swapPersistedCorpusTo(libraryB.entities, libraryB.claims)
    const result = await restoreFromRecovery()

    expect(result.success).toBe(false)
    if (!result.success) expect(result.error).toContain('verified')
    // The snapshot survives: it is still the only copy of library A.
    expect(localStorage.getItem(RECOVERY_KEY)).not.toBeNull()
  })

  it('rejects changed text under identical ids at the same count', async () => {
    await persistCanonicalEnvelope(envelopeFor([makeEntity('a-1', 'A')]))
    persistRecoverySnapshot(snapshotFor([makeEntity('a-1', 'A — edited text, same id')]))

    swapPersistedCorpusTo([makeEntity('a-1', 'A')], [])
    const result = await restoreFromRecovery()

    expect(result.success).toBe(false)
    expect(localStorage.getItem(RECOVERY_KEY)).not.toBeNull()
  })

  it('keeps the snapshot after a quota failure and consumes it once on a successful retry', async () => {
    await persistCanonicalEnvelope(envelopeFor([makeEntity('b-1', 'B')]))
    persistRecoverySnapshot(snapshotFor([makeEntity('a-1', 'A')]))

    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const failed = await restoreFromRecovery()
    expect(failed.success).toBe(false)
    if (!failed.success) expect(failed.error).toContain('QuotaExceededError')
    expect(localStorage.getItem(RECOVERY_KEY)).not.toBeNull()
    put.mockRestore()

    const retried = await restoreFromRecovery()
    expect(retried).toEqual({ success: true, snapshotCleared: true })
    expect(localStorage.getItem(RECOVERY_KEY)).toBeNull()
    expect((await readCanonicalEnvelope())?.state).toMatchObject({
      entities: [expect.objectContaining({ id: 'a-1' })],
    })

    // Consumed exactly once: a third restore finds no snapshot.
    await expect(restoreFromRecovery()).resolves.toEqual({
      success: false,
      error: 'No recovery snapshot found.',
    })
  })

  it('keeps the snapshot when the state changed again before the write landed', async () => {
    persistRecoverySnapshot(snapshotFor([makeEntity('a-1', 'A')]))

    let release!: () => void
    idbControl.pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const restoring = restoreFromRecovery()
    await new Promise((resolve) => setTimeout(resolve, 0))

    // A superseding edit queues a second write behind the restore's write.
    useStudioStore.setState({ entities: [makeEntity('sneaky', 'Sneaky')] })
    release()

    const result = await restoring
    expect(result.success).toBe(false)
    // The snapshot survives a superseded restore: disk no longer matches what
    // the restore applied, so claiming success would be false.
    expect(localStorage.getItem(RECOVERY_KEY)).not.toBeNull()
  })

  it('reports snapshotCleared=false when the cleanup is refused after a verified restore', async () => {
    persistRecoverySnapshot(snapshotFor([makeEntity('a-1', 'A')]))
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })

    const result = await restoreFromRecovery()

    expect(result).toEqual({ success: true, snapshotCleared: false })
    expect(useStudioStore.getState().entities.map((entity) => entity.id)).toContain('a-1')
  })
})
