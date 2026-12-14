import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { partializePersistedState } from './hydration'
import {
  canonicalStudioStorage,
  persistCanonicalEnvelope,
  resetCanonicalStorageForTests,
} from './canonical-storage'
import { readAllRevisionRecords, readIndexedRawRecord, writeRevisionRecords } from './canonical-storage-idb'
import { decryptAtRestWithKey, deriveAtRestKey, isAtRestEnvelope } from './at-rest-crypto'
import { getCanonicalStorageStatus } from './canonical-storage-status'
import {
  hasAtRestSessionKey,
  isAtRestEncryptionEnabled,
  lockAtRestSession,
  setAtRestUnlockInFlight,
} from './at-rest-session'
import {
  disableWorkspaceEncryption,
  enableWorkspaceEncryption,
  lockWorkspace,
  unlockWorkspace,
} from './at-rest-workspace'
import { isEncryptedRevisionRecord, appendEntityRevision } from './revision-storage'
import { EntitySchema } from './schema'
import { useStudioStore } from './store'
import * as canonicalIdb from './canonical-storage-idb'

const PASSPHRASE = 'correct horse battery staple'
const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, 'locks')
let lockQueue = Promise.resolve()

describe('at-rest security review remediations (Plan 252)', () => {
  beforeEach(async () => {
    lockQueue = Promise.resolve()
    localStorage.clear()
    sessionStorage.clear()
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          _name: string,
          _options: unknown,
          operation: () => Promise<unknown>,
        ) => {
          const previous = lockQueue
          let release: () => void = () => undefined
          lockQueue = new Promise<void>((resolve) => {
            release = resolve
          })
          await previous
          try {
            return await operation()
          } finally {
            release()
          }
        },
      },
    })
    await resetCanonicalStorageForTests()
    lockAtRestSession()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    if (originalLocksDescriptor) {
      Object.defineProperty(navigator, 'locks', originalLocksDescriptor)
    } else {
      Reflect.deleteProperty(navigator, 'locks')
    }
    vi.restoreAllMocks()
  })

  it('F1: a failed disable writes no plaintext because revisions are verified first', async () => {
    const entity = useStudioStore.getState().entities[0]
    expect(entity?.name).toBeTruthy()
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)
    await appendEntityRevision({
      id: 'security-review-revision-1',
      entityId: entity.id,
      createdAt: new Date().toISOString(),
      reason: 'save',
      bytes: JSON.stringify(entity).length,
      entity: EntitySchema.parse(entity),
    })

    // Corrupt one encrypted revision so its GCM tag no longer verifies.
    const revisions = await readAllRevisionRecords()
    const target = revisions.find(isEncryptedRevisionRecord)
    expect(target).toBeDefined()
    const tampered = { ...target, atRest: { ...target!.atRest, ciphertext: 'AAAA' } }
    await writeRevisionRecords([tampered])

    // Also block the failure-path restore so a prematurely written plaintext
    // record cannot be silently re-encrypted behind the test's back: with the
    // defect order the plaintext write lands and nothing repairs it, so the
    // on-disk assertions below are the detector.
    vi.spyOn(canonicalStudioStorage, 'setItem').mockRejectedValue(new Error('restore blocked'))

    const result = await disableWorkspaceEncryption()
    expect(result.ok).toBe(false)

    const raw = await readIndexedRawRecord()
    expect(isAtRestEnvelope(raw)).toBe(true)
    expect(JSON.stringify(raw)).not.toContain(entity.name)
    const stored = (await readAllRevisionRecords()).find(
      (record) => isEncryptedRevisionRecord(record) && record.id === tampered.id,
    )
    expect(stored && isEncryptedRevisionRecord(stored)).toBe(true)
    expect(isAtRestEncryptionEnabled()).toBe(true)
  })

  it('F4: canonical writes are refused while an unlock is still rehydrating', async () => {
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)

    const value = {
      state: partializePersistedState(useStudioStore.getState()),
      version: useStudioStore.persist.getOptions().version as number,
    }

    setAtRestUnlockInFlight(true)
    try {
      const blocked = await persistCanonicalEnvelope(value)
      expect(blocked.ok).toBe(false)
      expect(blocked.error).toContain('still being reloaded')
      expect(getCanonicalStorageStatus().mode).toBe('locked')
      // The encrypted corpus on disk was not overwritten.
      expect(isAtRestEnvelope(await readIndexedRawRecord())).toBe(true)
    } finally {
      setAtRestUnlockInFlight(false)
    }

    const allowed = await persistCanonicalEnvelope(value)
    expect(allowed.ok).toBe(true)
  })

  it('F5: enabling refuses when the stored library cannot be read', async () => {
    const readSpy = vi.spyOn(canonicalIdb, 'readIndexedRawRecord')
    readSpy.mockRejectedValueOnce(new Error('idb exploded'))
    try {
      const result = await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toContain('could not be read')
      expect(isAtRestEncryptionEnabled()).toBe(false)
      expect(await readIndexedRawRecord()).toBeNull()
    } finally {
      readSpy.mockRestore()
    }
  })

  it('F8: an unsupported KDF iteration count is refused with a distinct reason', async () => {
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)
    const raw = (await readIndexedRawRecord()) as Record<string, unknown>
    const salt = (raw.salt as string) ?? null
    expect(salt).toBeTruthy()
    const key = await deriveAtRestKey(PASSPHRASE, new Uint8Array(16))
    const outcome = await decryptAtRestWithKey(
      { ...(raw as object), iterations: 999_999 } as never,
      key,
    )
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.reason).toBe('kdf')
  })

  it('F4 wiring: a write during the real unlock window is refused, and rehydrate lands the corpus', async () => {
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)
    lockWorkspace()

    const originalRehydrate = useStudioStore.persist.rehydrate.bind(useStudioStore.persist)
    let windowResult: { ok: boolean; error: string | null } | null = null
    const rehydrateSpy = vi
      .spyOn(useStudioStore.persist, 'rehydrate')
      .mockImplementation(async () => {
        // The unlock's own key is installed but rehydration has not run: a
        // canonical write issued right now must be refused by the guard.
        windowResult = await persistCanonicalEnvelope({
          state: partializePersistedState(useStudioStore.getState()),
          version: useStudioStore.persist.getOptions().version as number,
        })
        return originalRehydrate()
      })

    try {
      const result = await unlockWorkspace(PASSPHRASE)
      expect(result.ok).toBe(true)
      expect(windowResult).not.toBeNull()
      expect(windowResult!.ok).toBe(false)
      expect(windowResult!.error).toContain('still being reloaded')
      // The real unlock rehydrated the corpus, so its own count check passes.
      expect(useStudioStore.getState().entities.length).toBeGreaterThan(0)
      expect(isAtRestEnvelope(await readIndexedRawRecord())).toBe(true)
    } finally {
      rehydrateSpy.mockRestore()
    }
  })

  it('F4 backstop: a rehydrate that does not load the corpus locks the workspace again', async () => {
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)
    lockWorkspace()

    const rehydrateSpy = vi
      .spyOn(useStudioStore.persist, 'rehydrate')
      .mockImplementation(async () => {
        // Simulate a rehydrate that resolves without loading the stored
        // corpus: the count check must catch it and re-lock.
      })

    try {
      const result = await unlockWorkspace(PASSPHRASE)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toContain('could not be reloaded')
      // The key was dropped again: the workspace is locked, not silently open.
      expect(hasAtRestSessionKey()).toBe(false)
      expect(isAtRestEncryptionEnabled()).toBe(true)
      expect(isAtRestEnvelope(await readIndexedRawRecord())).toBe(true)
    } finally {
      rehydrateSpy.mockRestore()
    }
  })

  it('sanity: the canonical key is unchanged and a clean disable still works', async () => {
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)
    expect((await disableWorkspaceEncryption()).ok).toBe(true)
    expect(isAtRestEncryptionEnabled()).toBe(false)
    expect(isAtRestEnvelope(await readIndexedRawRecord())).toBe(false)
  })
})
